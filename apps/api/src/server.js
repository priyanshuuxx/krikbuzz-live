import http from 'node:http';
import crypto from 'node:crypto';
import express from 'express';
import cors from 'cors';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import webpush from 'web-push';
import { WebSocketServer } from 'ws';
import { state, persist, id, publicUser } from './store.js';
import { BUCKETS, applyDelivery, bucketFor, nextOutcome, oversText, pointsFor } from './engine.js';
import { PostgresPersistence } from './db.js';
import { RedisInfrastructure } from './redis.js';
import { aiStatus, generateCommentary, moderateChat } from './ai.js';

const PORT = Number(process.env.PORT || 3000);
const JWT_SECRET = process.env.JWT_SECRET || 'local-development-secret-change-me';
const app = express();
const server = http.createServer(app);
const wss = new WebSocketServer({ noServer: true });
const clients = new Set();
const loginAttempts = new Map();
const chatAttempts = new Map();
const db = new PostgresPersistence();
const redis = new RedisInfrastructure();
const distributedSeqs = new Set();
const outboxOwner = crypto.randomUUID();
const pushConfigured = Boolean(process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY && process.env.VAPID_SUBJECT);
if (pushConfigured) webpush.setVapidDetails(process.env.VAPID_SUBJECT, process.env.VAPID_PUBLIC_KEY, process.env.VAPID_PRIVATE_KEY);
state.pushSubscriptions ||= [];

app.use(cors());
app.use(express.json({ limit: '32kb' }));
app.use((req, res, next) => { res.setHeader('X-Content-Type-Options', 'nosniff'); res.setHeader('X-Frame-Options', 'DENY'); next(); });

function sign(user) { return jwt.sign({ sub: user.id, role: user.role, name: user.name }, JWT_SECRET, { expiresIn: '7d' }); }
function auth(req, res, next) {
  const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  try { const claims = jwt.verify(token, JWT_SECRET); req.user = state.users.find((u) => u.id === claims.sub); if (!req.user) throw new Error('missing'); next(); }
  catch { res.status(401).json({ error: 'Authentication required' }); }
}
function admin(req, res, next) { if (req.user?.role !== 'admin') return res.status(403).json({ error: 'Admin role required' }); next(); }
function validEmail(email) { return typeof email === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email); }
function matchOr404(req, res) { const match = state.matches[req.params.id]; if (!match) res.status(404).json({ error: 'Match not found' }); return match; }
function currentOverRuns(match, innings = match.innings, over = match.score.over) { return match.balls.filter((b) => b.innings === innings && b.over === over).reduce((sum, b) => sum + b.totalRuns, 0); }
function snapshot(match) { return { runs: match.score.runs, wickets: match.score.wickets, overs: oversText(match.score.legalBalls), legalBalls: match.score.legalBalls, runRate: match.score.legalBalls ? Number((match.score.runs / (match.score.legalBalls / 6)).toFixed(2)) : 0, boundaries: match.score.boundaries, extras: match.score.extras, innings: match.innings, target: match.target, striker: match.score.striker, nonStriker: match.score.nonStriker, batterStats: match.score.batterStats || {}, bowlerStats: match.score.bowlerStats || {} }; }
function inningsSummary(match) { const top = Object.entries(match.score.batterStats || {}).sort((a, b) => b[1].runs - a[1].runs)[0]; return { id: id(), matchId: match.id, cycle: match.cycle, innings: match.innings, highlights: [`${match.score.runs}/${match.score.wickets} from ${oversText(match.score.legalBalls)} overs.`, `${top?.[0] || 'The batting unit'} led the scoring with ${top?.[1]?.runs || 0} runs.`, `${match.score.boundaries.fours} fours and ${match.score.boundaries.sixes} sixes shaped the innings.`], createdAt: new Date().toISOString() }; }
function broadcast(matchId, message) { const payload = JSON.stringify(message); for (const client of clients) if (client.matchId === matchId && client.ws.readyState === 1) { if (client.replaying && message.type === 'ball') { client.queued.set(message.seq, message); continue; } if (client.ws.bufferedAmount > 1_000_000) { client.ws.close(1013, 'Slow client'); continue; } client.ws.send(payload); } }
async function publish(matchId, message) { if (!redis.enabled) return true; try { return await redis.publish({ matchId, ...message }); } catch (error) { console.error('redis publish failed', error.message); return false; } }
async function drainOutbox() { if (!db.enabled || !redis.enabled) return; try { for (const item of await db.claimOutbox(outboxOwner)) { const payload = typeof item.payload === 'string' ? JSON.parse(item.payload) : item.payload; const published = await publish(payload.matchId, { type: item.event_type, ...payload }); if (published) await db.markOutboxPublished(item.id, outboxOwner); else await db.releaseOutbox(item.id, outboxOwner); } } catch (error) { console.error('outbox drain failed', error.message); } }

app.get('/api/health', (_req, res) => res.json({ status: 'ok' }));
app.post('/api/auth/signup', async (req, res) => {
  const { email, password, name } = req.body || {}; const normalized = String(email || '').trim().toLowerCase();
  if (!validEmail(normalized) || typeof password !== 'string' || password.length < 8 || typeof name !== 'string' || name.trim().length < 2) return res.status(400).json({ error: 'Valid email, password (8+ characters), and name are required' });
  if (state.users.some((u) => u.email === normalized)) return res.status(409).json({ error: 'Email already registered' });
  const user = { id: id(), email: normalized, passwordHash: await bcrypt.hash(password, 12), name: name.trim().slice(0, 60), role: 'fan', createdAt: new Date().toISOString() }; state.users.push(user); await db.saveUser(user); persist(); res.status(201).json({ token: sign(user), user: publicUser(user) });
});
app.post('/api/auth/login', async (req, res) => {
  const normalized = String(req.body?.email || '').trim().toLowerCase(); const key = normalized || 'unknown'; const attempts = loginAttempts.get(key) || { count: 0, at: Date.now() }; if (Date.now() - attempts.at > 60_000) { attempts.count = 0; attempts.at = Date.now(); } if (attempts.count >= 10) return res.status(429).json({ error: 'Too many login attempts' }); attempts.count += 1; loginAttempts.set(key, attempts);
  const user = state.users.find((u) => u.email === normalized); if (!user || !(await bcrypt.compare(String(req.body?.password || ''), user.passwordHash))) return res.status(401).json({ error: 'Invalid email or password' }); attempts.count = 0; res.json({ token: sign(user), user: publicUser(user) });
});

app.get('/api/matches', (_req, res) => { const m = state.matches.demo; res.json([{ id: m.id, title: m.title, status: m.status, simulated: m.simulated, innings: m.innings, score: snapshot(m), teams: m.teams, updatedAt: m.updatedAt }]); });
app.get('/api/matches/:id', (req, res) => { const m = matchOr404(req, res); if (m) res.json({ ...m, score: snapshot(m), passwordHash: undefined }); });
app.get('/api/matches/:id/balls', (req, res) => { const m = matchOr404(req, res); if (!m) return; const since = Number.isFinite(Number(req.query.since)) ? Number(req.query.since) : 0; res.json({ balls: m.balls.filter((b) => b.seq > since).sort((a, b) => a.seq - b.seq) }); });
app.get('/api/matches/:id/leaderboard', (req, res) => { const m = matchOr404(req, res); if (!m) return; const scores = new Map(); for (const p of m.predictions.filter((x) => x.settled)) scores.set(p.userId, (scores.get(p.userId) || 0) + p.points); const result = [...scores.entries()].map(([userId, points]) => ({ userId, name: state.users.find((u) => u.id === userId)?.name || 'Fan', points })).sort((a, b) => b.points - a.points || a.name.localeCompare(b.name)).map((x, i) => ({ rank: i + 1, ...x })); res.json({ leaderboard: result }); });
app.get('/api/matches/:id/summaries', (req, res) => { const m = matchOr404(req, res); if (m) res.json({ summaries: m.summaries || [] }); });

app.post('/api/matches/:id/predictions', auth, async (req, res) => { const m = matchOr404(req, res); if (!m) return; const innings = Number(req.body?.innings); const over = Number(req.body?.over ?? req.body?.overNumber ?? m.score.over + 1); const bucket = req.body?.bucket; if (![1, 2].includes(innings) || !Number.isInteger(over) || !BUCKETS.includes(bucket)) return res.status(400).json({ error: 'innings, over and a valid bucket are required' }); const locked = m.innings > innings || (m.innings === innings && m.score.over > over) || (m.innings === innings && m.score.over === over && m.balls.some((b) => b.innings === innings && b.over === over)); if (locked) return res.status(409).json({ error: 'Prediction is locked for this over' }); if (m.predictions.some((p) => p.userId === req.user.id && p.innings === innings && p.over === over && p.cycle === m.cycle)) return res.status(409).json({ error: 'Only one prediction per over is allowed' }); const prediction = { id: id(), userId: req.user.id, innings, over, bucket, cycle: m.cycle, points: 0, settled: false, createdAt: new Date().toISOString() }; const inserted = await db.savePrediction(m.id, prediction); if (!inserted) return res.status(409).json({ error: 'Only one prediction per over is allowed' }); m.predictions.push(prediction); persist(); res.status(201).json({ prediction }); });

const abuse = /(?:kill\s+yourself|fuck|bitch|chutiya|madarchod|mc\b|bc\b|hate\s+you)/i;
app.get('/api/matches/:id/chat', (req, res) => { const m = matchOr404(req, res); if (m) res.json({ messages: m.chat.slice(-100) }); });
app.post('/api/matches/:id/chat', auth, async (req, res) => { const m = matchOr404(req, res); if (!m) return; const text = String(req.body?.text || '').trim(); if (!text || text.length > 280) return res.status(400).json({ error: 'Message must be between 1 and 280 characters' }); const moderation = await moderateChat(text); if (!moderation.allowed) return res.status(422).json({ error: 'Message rejected by safety moderation' }); const key = req.user.id; const distributedLimit = await redis.rateLimit(`krikbuzz:chat:${key}`, 5, 10); if (distributedLimit && !distributedLimit.allowed) return res.status(429).json({ error: 'Chat rate limit reached; try again shortly' }); const recent = (chatAttempts.get(key) || []).filter((t) => Date.now() - t < 10_000); if (!distributedLimit && recent.length >= 5) { chatAttempts.set(key, recent); return res.status(429).json({ error: 'Chat rate limit reached; try again shortly' }); } recent.push(Date.now()); chatAttempts.set(key, recent); const message = { id: id(), userId: req.user.id, name: req.user.name, text, createdAt: new Date().toISOString() }; m.chat.push(message); await db.saveChat(m.id, message); persist(); broadcast(m.id, { type: 'chat', message }); await publish(m.id, { type: 'chat', message }); res.status(201).json({ message }); });

function answerFor(match, question) { const q = String(question || '').toLowerCase(); const batterStats = Object.entries(match.score.batterStats || {}).sort((a, b) => b[1].runs - a[1].runs); const bowlerStats = Object.entries(match.score.bowlerStats || {}).sort((a, b) => b[1].wickets - a[1].wickets || b[1].runs - a[1].runs); const topScorer = batterStats[0] ? `${batterStats[0][0]} leads the scorecard with ${batterStats[0][1].runs} runs` : 'No batter has scored yet'; const topBowler = bowlerStats[0] ? `${bowlerStats[0][0]} leads the bowling figures with ${bowlerStats[0][1].wickets} wickets` : 'No bowler has a wicket yet'; if (/top scorer|most runs|best batter/.test(q)) return topScorer; if (/top bowler|most wickets|best bowler/.test(q)) return topBowler; if (/run rate|current rate/.test(q)) return `The current run rate is ${snapshot(match).runRate.toFixed(2)} runs per over.`; if (/wicket|dismiss/.test(q)) return `${match.score.wickets} wicket${match.score.wickets === 1 ? '' : 's'} have fallen in innings ${match.innings}.`; if (/boundary|four|six/.test(q)) return `${match.score.boundaries.fours} fours and ${match.score.boundaries.sixes} sixes have been recorded.`; if (/previous over|last over/.test(q)) { const over = Math.max(0, match.score.over - 1); return `Over ${over + 1} produced ${currentOverRuns(match, match.innings, over)} runs in the live feed.`; } if (/leaderboard|prediction/.test(q)) return 'The prediction leaderboard updates as over results settle; submit a prediction to join it.'; if (/needed|required|win/.test(q)) return match.target ? `${Math.max(0, match.target - match.score.runs)} runs are needed from ${Math.max(0, 120 - match.score.legalBalls)} legal balls.` : 'This simulated innings has no target yet.'; return 'I can answer questions about the live score, top scorer, top bowler, run rate, wickets, boundaries, recent overs, and prediction leaderboard.'; }
app.post('/api/matches/:id/ask', (req, res) => { const m = matchOr404(req, res); if (!m) return; const question = String(req.body?.question || '').trim(); if (!question || question.length > 240) return res.status(400).json({ error: 'Ask a concise match question' }); res.json({ answer: answerFor(m, question), sourceSeq: m.seq, generated: false }); });
app.post('/api/matches/:id/simulate', auth, admin, async (req, res) => { const m = matchOr404(req, res); if (!m) return; await simulateBall(true); res.status(202).json({ accepted: true, seq: m.seq }); });
app.get('/api/push/config', (_req, res) => res.json({ configured: pushConfigured, publicKey: pushConfigured ? process.env.VAPID_PUBLIC_KEY : null }));
app.post('/api/push/subscribe', auth, async (req, res) => { if (!pushConfigured) return res.status(503).json({ error: 'Push delivery requires VAPID keys in the deployment environment' }); const subscription = req.body?.subscription; if (!subscription?.endpoint || !subscription?.keys?.p256dh || !subscription?.keys?.auth) return res.status(400).json({ error: 'Valid push subscription is required' }); const record = { id: id(), userId: req.user.id, subscription, createdAt: new Date().toISOString() }; state.pushSubscriptions = state.pushSubscriptions.filter((x) => x.subscription.endpoint !== subscription.endpoint); state.pushSubscriptions.push(record); await db.saveSubscription(record); persist(); res.status(201).json({ subscribed: true }); });
app.delete('/api/push/subscribe', auth, async (req, res) => { const endpoint = String(req.body?.endpoint || ''); state.pushSubscriptions = state.pushSubscriptions.filter((x) => x.subscription.endpoint !== endpoint); await db.removeSubscription(endpoint); persist(); res.json({ removed: true }); });

async function simulateBall(manual = false) {
  if (!manual && !(await redis.acquireSimulatorLease())) return null;
  const m = state.matches.demo; const outcome = nextOutcome((m.seq * 13 + m.cycle * 7 + 11) % 20); const seq = ++m.seq; const over = m.score.over; const delivery = { matchId: m.id, cycle: m.cycle, seq, innings: m.innings, over, delivery: m.score.ballInOver + 1, batter: m.score.striker, bowler: 'Vikram Rao', runs: outcome.runs || 0, extras: outcome.extras || {}, totalRuns: (outcome.runs || 0) + Object.values(outcome.extras || {}).reduce((a, b) => a + b, 0), wicket: outcome.wicket || null, legal: outcome.legal, label: outcome.label, timestamp: new Date().toISOString(), commentaryStatus: 'fallback' };
  const batter = m.score.striker; m.score = applyDelivery(m.score, outcome); m.score.batterStats = { ...(m.score.batterStats || {}) }; m.score.batterStats[batter] = { runs: (m.score.batterStats[batter]?.runs || 0) + (outcome.runs || 0), balls: (m.score.batterStats[batter]?.balls || 0) + (outcome.legal ? 1 : 0) }; m.score.bowlerStats = { ...(m.score.bowlerStats || {}) }; m.score.bowlerStats[delivery.bowler] = { runs: (m.score.bowlerStats[delivery.bowler]?.runs || 0) + delivery.totalRuns, wickets: (m.score.bowlerStats[delivery.bowler]?.wickets || 0) + (outcome.wicket ? 1 : 0) }; delivery.score = snapshot(m); m.balls.push(delivery);
  const fallback = { seq, text: outcome.wicket ? `Wicket! ${delivery.batter} is gone.` : `${delivery.batter} scores ${delivery.totalRuns}${delivery.totalRuns === 1 ? ' run' : ' runs'}.`, generated: false, provider: 'deterministic-fallback', createdAt: new Date().toISOString() }; m.commentary.push(fallback);
  const overEnded = outcome.legal && m.score.ballInOver === 0; const settled = [];
  if (overEnded) { const actual = bucketFor(currentOverRuns(m, m.innings, over)); for (const p of m.predictions.filter((x) => !x.settled && x.cycle === m.cycle && x.innings === m.innings && x.over === over)) { p.points = pointsFor(p.bucket, actual); p.actual = actual; p.settled = true; p.settledAt = new Date().toISOString(); settled.push(p); } }
  if (m.score.legalBalls >= 60) { const summary = inningsSummary(m); m.summaries = [...(m.summaries || []), summary].slice(-10); await db.saveSummary(summary); broadcast(m.id, { type: 'summary', summary }); m.innings = m.innings === 1 ? 2 : 1; if (m.innings === 1) m.cycle += 1; m.score = { ...m.score, ...Object.assign({}, (awaitlessInitial())) }; }
  m.updatedAt = new Date().toISOString();
  try { const persisted = await db.saveBall(m, delivery); if (!persisted) return null; await db.saveCommentary(m.id, fallback); await db.settlePredictions(m.id, settled); } catch (error) { console.error('durable event write failed', error.message); return null; }
  persist(); broadcast(m.id, { type: 'ball', ...delivery }); const published = await publish(m.id, { type: 'ball', ...delivery }); if (db.enabled && published) await db.markOutboxPublished(`${m.id}:${delivery.seq}`, outboxOwner); broadcast(m.id, { type: 'commentary', seq, text: fallback.text, generated: false }); if (overEnded) broadcast(m.id, { type: 'leaderboard', matchId: m.id });
  if (outcome.wicket) void notifyWicket(m, delivery);
  void generateCommentary(delivery).then(async (result) => { if (!result.generated) return; const item = { seq, text: result.text, generated: true, provider: result.provider, createdAt: new Date().toISOString() }; const found = m.commentary.find((x) => x.seq === seq); if (found) Object.assign(found, item); await db.saveCommentary(m.id, item); broadcast(m.id, { type: 'commentary', seq, text: item.text, generated: true, provider: item.provider }); });
  return delivery;
}
async function notifyWicket(match, delivery) { if (!pushConfigured) return; const payload = JSON.stringify({ title: 'Wicket · Krikbuzz Live', body: `${delivery.batter} is out at ${match.score.runs}/${match.score.wickets}.` }); for (const record of [...state.pushSubscriptions]) { try { await webpush.sendNotification(record.subscription, payload); } catch (error) { if ([404, 410].includes(error.statusCode)) { state.pushSubscriptions = state.pushSubscriptions.filter((x) => x.id !== record.id); await db.removeSubscription(record.subscription.endpoint); } } } persist(); }
function awaitlessInitial() { return { runs: 0, wickets: 0, legalBalls: 0, over: 0, ballInOver: 0, extras: { wides: 0, noballs: 0, byes: 0, legbyes: 0 }, boundaries: { fours: 0, sixes: 0 }, striker: 'Arjun Mehta', nonStriker: 'Rohan Iyer', lastBatterRuns: 0, batterStats: {}, bowlerStats: {} }; }

server.on('upgrade', (request, socket, head) => { const url = new URL(request.url, `http://${request.headers.host}`); if (url.pathname !== '/ws') return socket.destroy(); wss.handleUpgrade(request, socket, head, (ws) => wss.emit('connection', ws, request, url)); });
wss.on('connection', (ws, _request, url) => { const matchId = url.searchParams.get('matchId') || 'demo'; const since = Number(url.searchParams.get('since') || 0); const match = state.matches[matchId]; if (!match) return ws.close(1008, 'Unknown match'); const client = { ws, matchId, replaying: true, queued: new Map(), lastSent: since }; clients.add(client); ws.send(JSON.stringify({ type: 'connected', matchId, latestSeq: match.seq })); const boundary = match.seq; for (const ball of match.balls.filter((b) => b.seq > since && b.seq <= boundary).sort((a, b) => a.seq - b.seq)) { ws.send(JSON.stringify({ type: 'ball', ...ball })); client.lastSent = ball.seq; } client.replaying = false; for (const ball of [...client.queued.values()].sort((a, b) => a.seq - b.seq)) if (ball.seq > client.lastSent) { ws.send(JSON.stringify({ type: 'ball', ...ball })); client.lastSent = ball.seq; } client.queued.clear(); ws.on('pong', () => { client.alive = true; }); ws.on('close', () => clients.delete(client)); ws.on('error', () => clients.delete(client)); });
setInterval(() => { for (const c of clients) { if (c.alive === false) { c.ws.terminate(); clients.delete(c); continue; } c.alive = false; c.ws.ping(); } }, 30_000);
setInterval(() => { void simulateBall(); }, Number(process.env.SIM_INTERVAL_MS || 2800));

const webDist = new URL('../../web/dist/', import.meta.url); app.use(express.static(webDist.pathname)); app.get('*', (req, res, next) => req.path.startsWith('/api/') || req.path === '/ws' ? next() : res.sendFile(new URL('../../web/dist/index.html', import.meta.url).pathname, (err) => err && res.status(404).json({ error: 'Web client not built' })));

async function bootstrapAdmin() {
  const email = String(process.env.ADMIN_EMAIL || '').trim().toLowerCase(); const password = process.env.ADMIN_PASSWORD;
  if (!validEmail(email) || !password || password.length < 12 || state.users.some((user) => user.email === email)) return;
  const adminUser = { id: id(), email, passwordHash: await bcrypt.hash(password, 12), name: 'Match Operator', role: 'admin', createdAt: new Date().toISOString() }; state.users.push(adminUser); await db.saveUser(adminUser); persist();
}
await db.init();
await db.hydrate(state);
if (db.enabled && !state.users.length && process.env.ADMIN_EMAIL && process.env.ADMIN_PASSWORD) await bootstrapAdmin();
if (db.enabled) await db.saveMatch(state.matches.demo);
await redis.init((message) => { if (message.matchId !== 'demo') return; if (message.type === 'ball') { const key = `${message.matchId}:${message.seq}`; if (distributedSeqs.has(key)) return; distributedSeqs.add(key); const localMatch = state.matches.demo; if (message.seq > localMatch.seq) { localMatch.seq = message.seq; localMatch.cycle = message.cycle; localMatch.innings = message.innings; localMatch.score = { ...localMatch.score, ...message.score, over: Math.floor(message.score.legalBalls / 6), ballInOver: message.score.legalBalls % 6, lastBatterRuns: localMatch.score.lastBatterRuns || 0 }; if (!localMatch.balls.some((ball) => ball.seq === message.seq)) localMatch.balls.push(message); } broadcast(message.matchId, message); } else if (message.type === 'chat') broadcast(message.matchId, message); });
await drainOutbox();
setInterval(() => { void drainOutbox(); }, 1000);
if (!db.enabled) await bootstrapAdmin();
server.listen(PORT, () => console.log(`Krikbuzz Live API listening on http://localhost:${PORT}`));
