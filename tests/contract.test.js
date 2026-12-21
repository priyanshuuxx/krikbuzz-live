import test from 'node:test';
import assert from 'node:assert/strict';
import { launch } from './server-fixture.js';

test('organizer REST contract and authorization boundaries', async (t) => {
  const base = process.env.CONTRACT_BASE_URL || (await launch(t)).base;
  const request = async (path, options = {}) => { const response = await fetch(`${base}${path}`, { ...options, headers: { 'content-type': 'application/json', ...(options.headers || {}) } }); return { status: response.status, body: await response.json() }; };
  assert.deepEqual((await request('/api/health')).body, { status: 'ok' });
  const matches = await request('/api/matches'); assert.equal(matches.status, 200); assert.equal(matches.body.some((m) => m.id === 'demo'), true);
  const email = `contract-${Date.now()}@example.com`; const signup = await request('/api/auth/signup', { method: 'POST', body: JSON.stringify({ email, password: 'password123', name: 'Contract Fan' }) }); assert.equal(signup.status, 201); assert.equal(signup.body.user.role, 'fan'); assert.equal('passwordHash' in signup.body.user, false);
  const login = await request('/api/auth/login', { method: 'POST', body: JSON.stringify({ email, password: 'password123' }) }); assert.equal(login.status, 200); const auth = { authorization: `Bearer ${login.body.token}` };
  const balls = await request('/api/matches/demo/balls?since=0'); assert.equal(balls.status, 200); assert.equal(Array.isArray(balls.body.balls), true);
  const prediction = await request('/api/matches/demo/predictions', { method: 'POST', headers: auth, body: JSON.stringify({ innings: matches.body[0].innings, bucket: '6-10' }) }); assert.ok([201, 409].includes(prediction.status));
  assert.equal((await request('/api/matches/demo/leaderboard')).status, 200); assert.equal((await request('/api/matches/demo/chat')).status, 200); assert.equal((await request('/api/matches/demo/ask', { method: 'POST', body: JSON.stringify({ question: 'What is the current run rate?' }) })).status, 200);
  const abusive = await request('/api/matches/demo/chat', { method: 'POST', headers: auth, body: JSON.stringify({ text: 'You are a bitch' }) }); assert.equal(abusive.status, 422);
  assert.equal((await request('/api/matches/demo/simulate', { method: 'POST', headers: auth })).status, 403);
});
