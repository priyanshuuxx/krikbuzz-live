import http from 'node:http';
import crypto from 'node:crypto';
import { takeCoverage } from 'node:v8';
import express from 'express';
import cors from 'cors';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import webpush from 'web-push';
import { WebSocketServer } from 'ws';
import { state, persist, id, publicUser } from './store.js';
import { BUCKETS, bucketFor, INNINGS_BALLS, inningsEnded, nextInnings, nextOutcome, oversText, predictionOpen, scoreDelivery, settleOver } from './engine.js';
import { PostgresPersistence } from './db.js';
import { RedisInfrastructure } from './redis.js';
import { aiDiagnostics, aiStatus, deliveryText, generateCommentary, generateSummary, moderateChat } from './ai.js';
import { OrderedFeed, readCursor } from './realtime.js';

const PORT = Number(process.env.PORT || 3000);
const JWT_SECRET = process.env.JWT_SECRET || 'local-development-secret-change-me';
const isProduction = process.env.NODE_ENV === 'production';
const allowedOrigins = new Set(String(process.env.ALLOWED_ORIGINS || '').split(',').map((origin) => origin.trim()).filter(Boolean));
if (isProduction && (!process.env.JWT_SECRET || !process.env.DATABASE_URL || !process.env.REDIS_URL)) throw new Error('Production requires JWT_SECRET, DATABASE_URL, and REDIS_URL');
const app = express();
const server = http.createServer(app);
const wss = new WebSocketServer({ noServer: true });
const clients = new Set();
const loginAttempts = new Map();
const chatAttempts = new Map();
const signupAttempts = new Map();
const askAttempts = new Map();
const db = new PostgresPersistence();
const redis = new RedisInfrastructure();
const pendingSignups = new Set();
let runningDelivery = Promise.resolve();
let syncing = null;
let draining = false;
const outboxOwner = crypto.randomUUID();
const pushConfigured = Boolean(process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY && process.env.VAPID_SUBJECT);
if (pushConfigured) webpush.setVapidDetails(process.env.VAPID_SUBJECT, process.env.VAPID_PUBLIC_KEY, process.env.VAPID_PRIVATE_KEY);
state.pushSubscriptions ||= [];

app.use(cors({ origin(origin, callback) {
  if (!origin || !isProduction || allowedOrigins.has(origin)) return callback(null, true);
  return callback(new Error('Origin is not allowed'));
} }));
app.use(express.json({ limit: '32kb' }));
app.use((req, res, next) => { res.setHeader('X-Content-Type-Options', 'nosniff'); res.setHeader('X-Frame-Options', 'DENY'); next(); });

function sign(user) { return jwt.sign({ sub: user.id, role: user.role, name: user.name }, JWT_SECRET, { expiresIn: '7d' }); }
function clientAddress(req) { return req.socket.remoteAddress || 'unknown'; }
async function auth(req, res, next) {
  const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  try {
    if (!/^Bearer\s+/i.test(req.headers.authorization || '')) throw new Error('missing bearer token');
    const claims = jwt.verify(token, JWT_SECRET, { algorithms: ['HS256'] });
    req.user = await findUser('id', claims.sub);
    if (!req.user) throw new Error('missing user');
    next();
  }
  catch { res.status(401).json({ error: 'Authentication required' }); }
}
function admin(req, res, next) { if (req.user?.role !== 'admin') return res.status(403).json({ error: 'Admin role required' }); next(); }
function validEmail(email) { return typeof email === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email); }
function findUser(field, value) {
  return db.enabled ? db.findUser(field, value) : state.users.find((user) => user[field] === value);
}
function matchOr404(req, res) {
  const match = Object.hasOwn(state.matches, req.params.id) && state.matches[req.params.id];
  if (!match) res.status(404).json({ error: 'Match not found' });
  return match;
}
function currentOverRuns(match, innings = match.innings, over = match.score.over) {
  return match.balls.filter((ball) => ball.cycle === match.cycle && ball.innings === innings && ball.over === over)
    .reduce((sum, ball) => sum + ball.totalRuns, 0);
}
function snapshot(match) {
  const score = match.score;
  const ballsLeft = Math.max(0, INNINGS_BALLS - score.legalBalls);
  return {
    runs: score.runs, wickets: score.wickets, overs: oversText(score.legalBalls), legalBalls: score.legalBalls,
    runRate: score.legalBalls ? Number((score.runs * 6 / score.legalBalls).toFixed(2)) : 0,
    requiredRunRate: match.target && ballsLeft ? Number((Math.max(0, match.target - score.runs) * 6 / ballsLeft).toFixed(2)) : null,
    boundaries: score.boundaries, extras: score.extras, innings: match.innings, target: match.target,
    striker: score.striker, nonStriker: score.nonStriker, batterStats: score.batterStats || {}, bowlerStats: score.bowlerStats || {}
  };
}
function inningsFacts(match) {
  const top = Object.entries(match.score.batterStats || {}).sort((a, b) => b[1].runs - a[1].runs)[0];
  const overs = new Map();
  for (const ball of match.balls) {
    if (ball.cycle === match.cycle && ball.innings === match.innings) {
      overs.set(ball.over, (overs.get(ball.over) || 0) + ball.totalRuns);
    }
  }
  const [bestOver, bestRuns] = [...overs].sort((a, b) => b[1] - a[1])[0];
  return [
    `Innings closed at ${match.score.runs}/${match.score.wickets} from ${oversText(match.score.legalBalls)} overs.`,
    `${top[0]} led the batting with ${top[1].runs} runs.`,
    `Over ${bestOver + 1} produced an innings-high ${bestRuns} runs.`,
    `The innings included ${match.score.boundaries.fours} fours and ${match.score.boundaries.sixes} sixes.`,
    ...(match.target ? [match.score.runs >= match.target ? 'The chase reached its target.' : `The chase finished ${match.target - match.score.runs} runs short of the target.`] : [])
  ];
}
function broadcast(matchId, message) {
  for (const client of clients) {
    if (client.matchId !== matchId || client.ws.readyState !== 1) continue;
    if (message.type === 'ball') client.feed.live(message);
    else if (client.ws.bufferedAmount <= 1_000_000) client.ws.send(JSON.stringify(message));
  }
}
async function publish(matchId, message) { if (!redis.enabled) return true; try { return await redis.publish({ matchId, ...message }); } catch (error) { console.error('redis publish failed', error.message); return false; } }
async function drainOutbox() {
  if (!db.enabled || !redis.enabled || draining) return;
  draining = true;
  try {
    for (const item of await db.claimOutbox(outboxOwner)) {
      if (await publish(item.payload.matchId, { ...item.payload, type: item.event_type })) {
        await db.markOutboxPublished(item.id, outboxOwner);
      } else {
        await db.releaseOutbox(item.id, outboxOwner);
      }
    }
  } catch (error) {
    console.error('outbox drain failed', error.message);
  } finally {
    draining = false;
  }
}

function syncMatch() {
  if (!db.enabled) return Promise.resolve();
  if (syncing) return syncing;
  syncing = (async () => {
    const match = state.matches.demo;
    const cursor = match.balls.at(-1)?.seq || 0;
    const events = await db.readBalls(match.id, cursor);
    // Avoid a second PostgreSQL round trip during the normal no-op poll. Redis
    // delivers cross-instance notifications immediately; this poll is only a
    // recovery path for missed notifications or a subscriber reconnect.
    if (!events.length) return;
    const latest = await db.readMatchState(match.id);
    if (latest && latest.seq > match.seq) Object.assign(match, latest);
    for (const event of events) {
      if (event.seq <= (match.balls.at(-1)?.seq || 0)) continue;
      match.balls.push(event);
      broadcast(match.id, { ...event, type: 'ball' });
      if (event.score.legalBalls % 6 === 0 || event.inningsEnded) broadcast(match.id, { type: 'leaderboard' });
    }
  })().finally(() => { syncing = null; });
  return syncing;
}

function reportBackgroundError(error) {
  console.error('Background task failed', error.message);
}

const route = (handler) => (req, res, next) => Promise.resolve(handler(req, res)).catch(next);


app.get('/api/health', (_req, res) => res.json({ status: 'ok' }));
app.get('/api/ai/status', (_req, res) => res.json({ configured: aiStatus.configured, provider: aiStatus.provider, model: aiStatus.model, lastError: aiDiagnostics.lastError, lastStatus: aiDiagnostics.lastStatus, lastAt: aiDiagnostics.lastAt }));
app.post('/api/auth/signup', route(async (req, res) => {
  if (!allowLocal(signupAttempts, clientAddress(req), 12, 60_000)) return res.status(429).json({ error: 'Too many signup attempts' });
  const { email, password, name } = req.body || {}; const normalized = String(email || '').trim().toLowerCase();
  if (!validEmail(normalized) || typeof password !== 'string' || password.length < 8 || typeof name !== 'string' || name.trim().length < 2) return res.status(400).json({ error: 'Valid email, password (8+ characters), and name are required' });
  if (pendingSignups.has(normalized)) return res.status(409).json({ error: 'Email already registered' });
  pendingSignups.add(normalized);
  try {
    if (await findUser('email', normalized)) return res.status(409).json({ error: 'Email already registered' });
    const user = {
      id: id(), email: normalized, passwordHash: await bcrypt.hash(password, 12),
      name: name.trim().slice(0, 60), role: 'fan', createdAt: new Date().toISOString()
    };
    await db.saveUser(user);
    state.users.push(user);
    persist();
    res.status(201).json({ token: sign(user), user: publicUser(user) });
  } catch (error) {
    if (error.code === '23505') return res.status(409).json({ error: 'Email already registered' });
    throw error;
  } finally {
    pendingSignups.delete(normalized);
  }
}));
app.post('/api/auth/login', route(async (req, res) => {
  const normalized = String(req.body?.email || '').trim().toLowerCase();
  const key = crypto.createHash('sha256').update(`${clientAddress(req)}:${normalized}`).digest('hex');
  const distributed = await redis.rateLimit(`krikbuzz:login:${key}`, 10, 60);
  if (!(distributed?.allowed ?? allowLocal(loginAttempts, key, 10, 60_000))) {
    return res.status(429).json({ error: 'Too many login attempts' });
  }
  const user = await findUser('email', normalized);
  if (!user || !(await bcrypt.compare(String(req.body?.password || ''), user.passwordHash))) {
    return res.status(401).json({ error: 'Invalid email or password' });
  }
  loginAttempts.delete(key);
  res.json({ token: sign(user), user: publicUser(user) });
}));

function allowLocal(attempts, key, limit, windowMs) {
  const now = Date.now();
  if (attempts.size >= 10_000) {
    for (const [id, times] of attempts) if (times.at(-1) <= now - windowMs) attempts.delete(id);
    if (attempts.size >= 10_000 && !attempts.has(key)) return false;
  }
  const recent = (attempts.get(key) || []).filter((time) => time > now - windowMs);
  if (recent.length >= limit) return false;
  attempts.set(key, [...recent, now]);
  return true;
}

app.get('/api/matches', route(async (_req, res) => { await syncMatch(); const m = state.matches.demo; res.json([{ id: m.id, title: m.title, status: m.status, simulated: m.simulated, innings: m.innings, cycle: m.cycle, seq: m.seq, score: snapshot(m), teams: m.teams, updatedAt: m.updatedAt }]); }));
app.get('/api/matches/:id', (req, res) => { const m = matchOr404(req, res); if (m) res.json({ id: m.id, title: m.title, status: m.status, simulated: m.simulated, cycle: m.cycle, innings: m.innings, seq: m.seq, score: snapshot(m), teams: m.teams, updatedAt: m.updatedAt }); });
app.get('/api/matches/:id/balls', route(async (req, res) => {
  const match = matchOr404(req, res);
  if (!match) return;
  await syncMatch();
  res.json({ balls: match.balls.filter((ball) => ball.seq > readCursor(req.query.since)) });
}));
async function leaderboard(match) {
  if (db.enabled) return (await db.readLeaderboard(match.id)).map((row, i) => ({ rank: i + 1, ...row }));
  const scores = new Map();
  for (const prediction of match.predictions) {
    if (prediction.settled) scores.set(prediction.userId, (scores.get(prediction.userId) || 0) + prediction.points);
  }
  return [...scores.entries()].map(([userId, points]) => ({
    userId, name: state.users.find((user) => user.id === userId)?.name || 'Fan', points
  })).sort((a, b) => b.points - a.points || a.name.localeCompare(b.name) || a.userId.localeCompare(b.userId))
    .map((row, i) => ({ rank: i + 1, ...row }));
}
app.get('/api/matches/:id/leaderboard', route(async (req, res) => {
  const match = matchOr404(req, res);
  if (match) res.json({ leaderboard: await leaderboard(match) });
}));
app.get('/api/matches/:id/summaries', route(async (req, res) => {
  const match = matchOr404(req, res);
  if (match) res.json({ summaries: db.enabled ? await db.readSummaries(match.id) : match.summaries || [] });
}));
app.get('/api/matches/:id/commentary', route(async (req, res) => {
  const match = matchOr404(req, res);
  if (match) res.json({ commentary: db.enabled ? await db.readCommentary(match.id) : match.commentary.slice(-32).reverse() });
}));

app.get('/api/matches/:id/predictions', auth, route(async (req, res) => {
  const match = matchOr404(req, res);
  if (!match) return;
  const predictions = db.enabled ? await db.readPredictions(match.id, req.user.id) :
    match.predictions.filter((entry) => entry.userId === req.user.id).reverse();
  const settled = predictions.filter((entry) => entry.settled);
  res.json({
    predictions: predictions.slice(0, 20),
    settled: settled.length,
    correct: settled.filter((entry) => entry.bucket === entry.actual).length
  });
}));

app.post('/api/matches/:id/predictions', auth, route(async (req, res) => {
  const match = matchOr404(req, res);
  if (!match) return;
  if (db.enabled) await syncMatch();
  const innings = Number(req.body?.innings);
  const over = Number(req.body?.over ?? req.body?.overNumber ?? match.score.over + 1);
  const bucket = req.body?.bucket;
  if (![1, 2].includes(innings) || !Number.isInteger(over) || over < 0 || !BUCKETS.includes(bucket)) {
    return res.status(400).json({ error: 'innings, over and a valid bucket are required' });
  }
  if (!predictionOpen(match, innings, over)) return res.status(409).json({ error: 'Prediction is locked or unavailable for this over' });
  const duplicate = () => res.status(409).json({ error: 'Only one prediction per over is allowed' });
  if (match.predictions.some((p) => p.userId === req.user.id && p.innings === innings && p.over === over && p.cycle === match.cycle)) {
    return duplicate();
  }
  const prediction = { id: id(), userId: req.user.id, innings, over, bucket, cycle: match.cycle,
    points: 0, settled: false, createdAt: new Date().toISOString() };
  if (db.enabled) {
    const result = await db.savePrediction(match.id, prediction);
    if (result === 'locked') return res.status(409).json({ error: 'Prediction is locked for this over' });
    if (result === 'duplicate') return duplicate();
  } else {
    match.predictions.push(prediction);
    persist();
  }
  res.status(201).json({ prediction });
}));

app.get('/api/matches/:id/chat', route(async (req, res) => {
  const match = matchOr404(req, res);
  if (match) res.json({ messages: db.enabled ? await db.readChat(match.id) : match.chat.slice(-100) });
}));
app.post('/api/matches/:id/chat', auth, route(async (req, res) => {
  const match = matchOr404(req, res);
  if (!match) return;
  const text = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
  if (!text || text.length > 280) return res.status(400).json({ error: 'Message must be between 1 and 280 characters' });
  const key = req.user.id;
  const limit = await redis.rateLimit(`krikbuzz:chat:${key}`, 5, 10);
  if (!(limit?.allowed ?? allowLocal(chatAttempts, key, 5, 10_000))) {
    return res.status(429).json({ error: 'Chat rate limit reached; try again shortly' });
  }
  const moderation = await moderateChat(text);
  if (!moderation.allowed) return res.status(422).json({ error: 'Message rejected by safety moderation' });
  const message = { id: id(), userId: key, name: req.user.name, text, createdAt: new Date().toISOString() };
  await db.saveChat(match.id, message);
  match.chat.push(message);
  persist();
  broadcast(match.id, { type: 'chat', message });
  await publish(match.id, { type: 'chat', message });
  res.status(201).json({ message });
}));

async function answerFor(match, question) {
  const q = question.toLowerCase();
  const score = match.score;
  if (/\b(top scorer|most runs|best batter)\b/.test(q)) {
    const [top] = Object.entries(score.batterStats || {}).sort((a, b) => b[1].runs - a[1].runs);
    return top?.[1].runs ? `${top[0]} leads the scorecard with ${top[1].runs} runs.` : 'No batter has scored yet.';
  }
  if (/\b(top bowler|most wickets|best bowler)\b/.test(q)) {
    const [top] = Object.entries(score.bowlerStats || {}).sort((a, b) => b[1].wickets - a[1].wickets || a[1].runs - b[1].runs);
    return top?.[1].wickets ? `${top[0]} leads the bowling figures with ${top[1].wickets} wickets.` : 'No bowler has a wicket yet.';
  }
  if (/\b(required|needed|win|target)\b/.test(q)) {
    if (!match.target) return 'This simulated innings has no target yet.';
    const runs = Math.max(0, match.target - score.runs);
    const balls = Math.max(0, INNINGS_BALLS - score.legalBalls);
    return `${runs} runs are needed from ${balls} legal balls.${balls ? ` Required run rate ${(runs * 6 / balls).toFixed(2)}.` : ''}`;
  }
  if (/\b(run rate|current rate)\b/.test(q)) return `The current run rate is ${snapshot(match).runRate.toFixed(2)} runs per over.`;
  if (/\b(wickets?|dismissals?)\b/.test(q)) return `Wickets fallen in innings ${match.innings}: ${score.wickets}.`;
  if (/\b(boundar(?:y|ies)|fours?|sixes?)\b/.test(q)) return `${score.boundaries.fours} fours and ${score.boundaries.sixes} sixes have been recorded.`;
  if (/\b(previous over|last over)\b/.test(q)) {
    if (!score.over) return 'The first over has not finished yet.';
    return `Over ${score.over} produced ${currentOverRuns(match, match.innings, score.over - 1)} runs.`;
  }
  if (/\bleaderboard\b/.test(q)) {
    const [leader] = await leaderboard(match);
    return leader ? `${leader.name} leads with ${leader.points} points.` : 'No predictions have settled yet.';
  }
  if (/\b(?:current|live|total) score\b/.test(q)) return `${score.runs}/${score.wickets} after ${oversText(score.legalBalls)} overs.`;
  return 'I can answer questions about the stored demo match, including the score, top players, run rates, boundaries, recent overs, and the prediction leaderboard.';
}
app.post('/api/matches/:id/ask', route(async (req, res) => {
  const match = matchOr404(req, res);
  if (!match) return;
  if (!allowLocal(askAttempts, clientAddress(req), 20, 60_000)) return res.status(429).json({ error: 'Too many questions; try again shortly' });
  const question = typeof req.body?.question === 'string' ? req.body.question.trim() : '';
  if (!question || question.length > 240) return res.status(400).json({ error: 'Ask a concise match question' });
  await syncMatch();
  const sourceSeq = match.seq;
  res.json({ answer: await answerFor(match, question), sourceSeq, generated: false });
}));
app.post('/api/matches/:id/simulate', auth, admin, route(async (req, res) => {
  const match = matchOr404(req, res);
  if (!match) return;
  const delivery = await queueDelivery(true);
  if (!delivery) return res.status(503).json({ error: 'Delivery could not be committed. Try again.' });
  res.status(202).json({ accepted: true, seq: delivery.seq });
}));
app.get('/api/push/config', (_req, res) => res.json({ configured: pushConfigured, publicKey: pushConfigured ? process.env.VAPID_PUBLIC_KEY : null }));
function approvedPushEndpoint(value) {
  if (typeof value !== 'string' || value.length > 4096) return false;
  try {
    const url = new URL(value);
    const provider = ['fcm.googleapis.com', 'updates.push.services.mozilla.com'].includes(url.hostname) ||
      url.hostname === 'web.push.apple.com' || url.hostname.endsWith('.push.apple.com');
    return provider && url.protocol === 'https:' && !url.port && !url.username && !url.password;
  } catch {
    return false;
  }
}

app.post('/api/push/subscribe', auth, route(async (req, res) => {
  if (!pushConfigured) return res.status(503).json({ error: 'Push delivery requires VAPID keys in the deployment environment' });
  const subscription = req.body?.subscription;
  if (!approvedPushEndpoint(subscription?.endpoint) ||
      !/^[\w-]{87}$/.test(subscription?.keys?.p256dh || '') ||
      !/^[\w-]{22}$/.test(subscription?.keys?.auth || '')) {
    return res.status(400).json({ error: 'Valid push subscription is required' });
  }
  const record = { id: id(), userId: req.user.id, subscription, createdAt: new Date().toISOString() };
  await db.saveSubscription(record);
  state.pushSubscriptions = state.pushSubscriptions.filter((x) => x.subscription.endpoint !== subscription.endpoint);
  state.pushSubscriptions.push(record);
  persist();
  res.status(201).json({ subscribed: true });
}));

app.delete('/api/push/subscribe', auth, route(async (req, res) => {
  const endpoint = String(req.body?.endpoint || '');
  await db.removeSubscription(endpoint, req.user.id);
  state.pushSubscriptions = state.pushSubscriptions.filter((x) => x.subscription.endpoint !== endpoint || x.userId !== req.user.id);
  persist();
  res.json({ removed: true });
}));

function queueDelivery(manual = false) {
  const delivery = runningDelivery.then(() => simulateBall(manual));
  runningDelivery = delivery.catch(reportBackgroundError);
  return delivery;
}

async function simulateBall(manual) {
  if (!manual && !(await redis.acquireSimulatorLease())) return null;
  await syncMatch();
  const match = state.matches.demo;
  const outcome = nextOutcome((match.seq * 13 + match.cycle * 7 + 11) % 20);
  const score = scoreDelivery(match, outcome, 'Vikram Rao');
  const inningsComplete = inningsEnded(match, score);
  const delivery = {
    matchId: match.id, cycle: match.cycle, seq: match.seq + 1, innings: match.innings,
    over: match.score.over, delivery: match.score.ballInOver + 1,
    batter: match.score.striker, bowler: 'Vikram Rao', runs: outcome.runs || 0,
    extras: outcome.extras || {}, totalRuns: score.runs - match.score.runs,
    wicket: outcome.wicket ? { ...outcome.wicket, batter: match.score.striker } : null,
    legal: outcome.legal, label: outcome.label, timestamp: new Date().toISOString(),
    commentaryStatus: 'fallback', score: snapshot({ ...match, score }), inningsEnded: inningsComplete
  };
  const fallback = { seq: delivery.seq, text: deliveryText(delivery), generated: false,
    provider: 'deterministic-fallback', createdAt: delivery.timestamp };
  const finalOver = inningsComplete || (outcome.legal && score.ballInOver === 0);
  const overRuns = finalOver ? currentOverRuns(match) + delivery.totalRuns : 0;
  const facts = inningsComplete ? inningsFacts({ ...match, score, balls: [...match.balls, delivery] }) : null;
  const summary = facts && { id: id(), matchId: match.id, cycle: match.cycle, innings: match.innings,
    highlights: facts.slice(0, 3), sourceSeq: delivery.seq, generated: false, createdAt: delivery.timestamp };
  const next = { ...(inningsComplete ? nextInnings(match, score) : { score }), seq: delivery.seq, updatedAt: delivery.timestamp };
  const persisted = await db.saveBall({ ...match, ...next }, delivery, {
    fallback, summary, settle: finalOver ? { actual: bucketFor(overRuns) } : null
  });
  if (!persisted) return null;

  if (!db.enabled && finalOver) {
    match.predictions = match.predictions.map((p) => p.cycle === delivery.cycle &&
      p.innings === delivery.innings && p.over === delivery.over ? settleOver(p, overRuns, delivery.timestamp) : p);
  }
  match.commentary.push(fallback);
  const unseen = delivery.seq > (match.balls.at(-1)?.seq || 0);
  if (unseen) match.balls.push(delivery);
  if (delivery.seq >= match.seq) Object.assign(match, next);
  if (summary) match.summaries = [...(match.summaries || []), summary].slice(-10);
  persist();

  if (unseen) broadcast(match.id, { type: 'ball', ...delivery });
  if (finalOver) broadcast(match.id, { type: 'leaderboard' });
  if (summary) broadcast(match.id, { type: 'summary', summary });
  const published = await publish(match.id, { type: 'ball', ...delivery });
  if (db.enabled && redis.enabled && published) await db.markDirectPublish(`${match.id}:${delivery.seq}`);
  if (outcome.wicket) void notifyWicket(match, delivery).catch(reportBackgroundError);

  void generateCommentary(delivery).then(async (result) => {
    if (!result.generated) return;
    const item = { seq: delivery.seq, text: result.text, generated: true, provider: result.provider, createdAt: delivery.timestamp };
    await db.saveCommentary(match.id, item);
    Object.assign(fallback, item);
    persist();
    const message = { ...item, type: 'commentary' };
    broadcast(match.id, message);
    await publish(match.id, message);
  }).catch(reportBackgroundError);
  if (summary) void generateSummary(facts).then(async (result) => {
    if (!result.generated) return;
    const update = { ...summary, ...result };
    await db.saveSummary(update);
    Object.assign(summary, update);
    persist();
    broadcast(match.id, { type: 'summary', summary });
    await publish(match.id, { type: 'summary', summary });
  }).catch(reportBackgroundError);
  return delivery;
}
async function notifyWicket(match, delivery) { if (!pushConfigured) return; const payload = JSON.stringify({ title: 'Wicket · Krikbuzz Live', body: `${delivery.batter} is out at ${delivery.score.runs}/${delivery.score.wickets}.` }); for (const record of [...state.pushSubscriptions]) { try { await webpush.sendNotification(record.subscription, payload); } catch (error) { if ([404, 410].includes(error.statusCode)) { state.pushSubscriptions = state.pushSubscriptions.filter((x) => x.id !== record.id); await db.removeSubscription(record.subscription.endpoint); } } } persist(); }

server.on('upgrade', (request, socket, head) => {
  const origin = request.headers.origin;
  if ((isProduction && (!origin || !allowedOrigins.has(origin))) || (origin && allowedOrigins.size && !allowedOrigins.has(origin))) {
    socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
    return socket.destroy();
  }
  const ip = request.socket.remoteAddress || 'unknown';
  const ipClients = [...clients].filter((client) => client.ip === ip).length;
  if (clients.size >= 200 || ipClients >= 100) {
    socket.write('HTTP/1.1 429 Too Many Requests\r\nConnection: close\r\n\r\n');
    return socket.destroy();
  }
  const url = new URL(request.url, `http://${request.headers.host}`);
  if (url.pathname !== '/ws') return socket.destroy();
  wss.handleUpgrade(request, socket, head, (ws) => wss.emit('connection', ws, request, url, ip));
});
wss.on('connection', async (ws, _request, url, ip) => {
  const matchId = url.searchParams.get('matchId') || 'demo';
  if (!Object.hasOwn(state.matches, matchId)) return ws.close(1008, 'Unknown match');
  const match = state.matches[matchId];
  const cursor = readCursor(url.searchParams.get('since'));
  const closeSlow = () => ws.close(1013, 'Slow client');
  const send = (ball) => {
    if (ws.readyState !== 1) return false;
    if (ws.bufferedAmount > 1_000_000) { closeSlow(); return false; }
    ws.send(JSON.stringify({ ...ball, type: 'ball' }));
    return true;
  };
  const client = { ws, ip, matchId, feed: new OrderedFeed(cursor, send, closeSlow), alive: true };
  clients.add(client);
  ws.on('pong', () => { client.alive = true; });
  ws.on('close', () => clients.delete(client));
  ws.on('error', () => clients.delete(client));
  try {
    // The process hydrates the complete replay history and keeps the local
    // sequence current through direct commits and Redis reconciliation. Avoid
    // one Neon round trip per normal handshake; query the database only when a
    // reconnect cursor is ahead of this instance, which indicates stale local
    // state and requires an authoritative boundary check.
    let boundary = match.seq;
    if (db.enabled && cursor > boundary) boundary = (await db.readMatchState(matchId))?.seq ?? boundary;
    if (cursor > boundary) client.feed.cursor = 0;
    ws.send(JSON.stringify({ type: 'connected', matchId, latestSeq: boundary }));
    if (db.enabled) {
      while (client.feed.cursor < boundary && ws.readyState === 1) {
        const batch = await db.readBalls(matchId, client.feed.cursor);
        if (!batch.length) throw new Error('Replay history has a gap');
        for (const ball of batch) {
          if (ball.seq > boundary) break;
          if (!client.feed.replay(ball)) throw new Error('Replay stopped');
        }
      }
    } else {
      for (const ball of match.balls) {
        if (ball.seq > client.feed.cursor && ball.seq <= boundary && !client.feed.replay(ball)) throw new Error('Replay stopped');
      }
    }
    client.feed.finish();
  } catch {
    ws.close(1013, 'Retry replay');
  }
});
const heartbeatTimer = setInterval(() => { for (const c of clients) { if (c.alive === false) { c.ws.terminate(); clients.delete(c); continue; } c.alive = false; c.ws.ping(); } }, 30_000);

const webDist = new URL('../../web/dist/', import.meta.url); app.use(express.static(webDist.pathname)); app.get('*', (req, res, next) => req.path.startsWith('/api/') || req.path === '/ws' ? next() : res.sendFile(new URL('../../web/dist/index.html', import.meta.url).pathname, (err) => err && res.status(404).json({ error: 'Web client not built' })));
app.use((error, _req, res, _next) => {
  if (error.type === 'entity.parse.failed') return res.status(400).json({ error: 'Invalid JSON' });
  if (error.status === 413) return res.status(413).json({ error: 'Request body too large' });
  reportBackgroundError(error);
  res.status(503).json({ error: 'Temporarily unavailable. Try again.' });
});

async function bootstrapAdmin() {
  const email = String(process.env.ADMIN_EMAIL || '').trim().toLowerCase(); const password = process.env.ADMIN_PASSWORD;
  if (!validEmail(email) || !password || password.length < 12 || state.users.some((user) => user.email === email)) return;
  const adminUser = { id: id(), email, passwordHash: await bcrypt.hash(password, 12), name: 'Match Operator', role: 'admin', createdAt: new Date().toISOString() };
  try { await db.saveUser(adminUser); } catch (error) { if (error.code === '23505') return; throw error; }
  state.users.push(adminUser);
  persist();
}
await db.init();
await db.hydrate(state);
if (db.enabled) await bootstrapAdmin();
if (db.enabled) await db.saveMatch(state.matches.demo);
await redis.init((message) => {
  if (message.matchId !== 'demo') return;
  if (message.type === 'ball') {
    // Redis receives this payload only after the publishing instance has
    // committed the durable ball transaction. Forward it immediately to
    // connected clients, then reconcile local state from PostgreSQL. Ordered
    // feeds suppress any duplicate that reconciliation may observe.
    broadcast(message.matchId, message);
    if (db.enabled) void syncMatch().catch(reportBackgroundError);
    return;
  }
  if (message.type === 'chat') {
    const chat = state.matches.demo.chat;
    if (!chat.some((item) => item.id === message.message.id)) chat.push(message.message);
  }
  broadcast(message.matchId, message);
});
await drainOutbox();
const syncInterval = Number(process.env.SYNC_INTERVAL_MS ?? 1500);
const syncTimer = setInterval(() => {
  void drainOutbox();
  if (db.enabled && clients.size) void syncMatch().catch(reportBackgroundError);
}, 700);
const interval = Number(process.env.SIM_INTERVAL_MS ?? 2800);
let simulatorTimer = null;
if (interval > 0) {
  let ticking = false;
  simulatorTimer = setInterval(() => {
    if (ticking) return;
    ticking = true;
    void queueDelivery().catch(reportBackgroundError).finally(() => { ticking = false; });
  }, interval);
}
if (!db.enabled) await bootstrapAdmin();
server.listen(PORT, () => console.log(`Krikbuzz Live API listening on http://localhost:${server.address().port}`));
let shuttingDown = false;
async function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  clearInterval(heartbeatTimer);
  clearInterval(syncTimer);
  if (simulatorTimer) clearInterval(simulatorTimer);
  for (const client of clients) client.ws.terminate();
  clients.clear();
  await runningDelivery.catch(reportBackgroundError);
  await new Promise((resolve) => server.close(() => resolve()));
  await Promise.allSettled([redis.close(), db.close()]);
  if (process.env.NODE_V8_COVERAGE) takeCoverage();
}
process.once('SIGTERM', shutdown);
process.once('SIGINT', shutdown);
