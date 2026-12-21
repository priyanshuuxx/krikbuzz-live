import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import WebSocket from 'ws';
import { createClient } from 'redis';
import pg from 'pg';
import { RedisInfrastructure } from '../../apps/api/src/redis.js';
import { credentials, launch } from '../server-fixture.js';

const run = promisify(execFile);
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function eventually(check, message, attempts = 120) {
  for (let i = 0; i < attempts; i++) {
    if (await check()) return;
    await delay(25);
  }
  assert.fail(message);
}
async function freePort() {
  const server = createServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address();
  await new Promise((resolve) => server.close(resolve));
  return port;
}
async function startRedis(port) {
  const child = spawn('redis-server', ['--bind', '127.0.0.1', '--port', String(port), '--save', '', '--appendonly', 'no']);
  const exit = once(child, 'exit');
  await new Promise((resolve, reject) => {
    child.once('error', reject);
    child.stdout.on('data', (chunk) => {
      if (chunk.toString().includes('Ready to accept connections')) resolve();
    });
    void exit.then(() => reject(new Error('Isolated Redis exited before startup')));
  });
  return async () => {
    if (child.exitCode === null && child.signalCode === null) child.kill();
    await exit;
  };
}
async function watch(server, t, since = 0) {
  const socket = new WebSocket(server.base.replace('http', 'ws') + `/ws?matchId=demo&since=${since}`);
  const seqs = [];
  socket.on('message', (raw) => {
    const event = JSON.parse(raw);
    if (event.type === 'ball') seqs.push(event.seq);
  });
  t.after(() => socket.terminate());
  await once(socket, 'open');
  return seqs;
}

test('isolated PostgreSQL and Redis release checks', { timeout: 60_000 }, async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'kb-infra-'));
  const pgPort = await freePort();
  const redisPort = await freePort();
  const data = join(dir, 'postgres');
  let pool;
  let stopRedis;
  const backends = [];
  await run('initdb', ['-D', data, '-A', 'trust', '-U', 'audit', '--no-locale']);
  t.after(async () => {
    await Promise.all(backends.map((backend) => backend.stop()));
    await pool?.end();
    await stopRedis?.();
    await run('pg_ctl', ['-D', data, '-m', 'fast', 'stop']).catch(() => {});
    await rm(dir, { recursive: true, force: true });
  });
  await run('pg_ctl', ['-D', data, '-l', join(dir, 'pg.log'), '-o', `-h 127.0.0.1 -p ${pgPort} -k ${dir}`, '-w', 'start']);
  stopRedis = await startRedis(redisPort);
  const env = { DATABASE_URL: `postgresql://audit@127.0.0.1:${pgPort}/postgres`, REDIS_URL: `redis://127.0.0.1:${redisPort}` };
  pool = new pg.Pool({ connectionString: env.DATABASE_URL });
  const a = await launch(t, env);
  backends.push(a);
  const b = await launch(t, env);
  backends.push(b);
  const { body: admin } = await a.request('/api/auth/login', credentials);
  const { body: fan } = await a.signup();
  const sim = (server = a) => server.request('/api/matches/demo/simulate', {}, admin.token);
  const aFrames = await watch(a, t);
  const bFrames = await watch(b, t);

  await t.test('G1 publishes through Redis and both backend sockets receive the same three committed balls', async () => {
    const redis = createClient({ url: env.REDIS_URL });
    await redis.connect();
    const published = new Set();
    try {
      await redis.subscribe('krikbuzz:events', (raw) => {
        const event = JSON.parse(raw);
        if (event.type === 'ball') published.add(event.seq);
      });
      for (const backend of [a, b, a]) assert.equal((await sim(backend)).status, 202);
      await eventually(() => published.size === 3 && aFrames.length === 3 && bFrames.length === 3, 'Cross-instance delivery timed out');
      assert.deepEqual(aFrames, [1, 2, 3]);
      assert.deepEqual(bFrames, aFrames);
      assert.deepEqual([...published].sort(), aFrames);
    } finally { await redis.quit(); }
  });

  await t.test('cross-instance duplicate predictions create exactly one durable row', async () => {
    const prediction = { innings: 1, over: 1, bucket: '6-10' };
    const path = '/api/matches/demo/predictions';
    const result = await Promise.all([a.request(path, prediction, fan.token), b.request(path, prediction, fan.token)]);
    assert.deepEqual(result.map((x) => x.status).sort(), [201, 409]);
    assert.equal((await pool.query('SELECT id FROM predictions')).rowCount, 1);
  });

  await t.test('forced PostgreSQL error rolls back event, score, settlement and publication', async () => {
    const before = (await pool.query('SELECT seq, score FROM matches')).rows[0];
    await pool.query(`CREATE FUNCTION audit_reject_event() RETURNS trigger LANGUAGE plpgsql AS
      $$ BEGIN RAISE EXCEPTION 'audit rollback'; END; $$;
      CREATE TRIGGER audit_abort BEFORE INSERT ON commentary FOR EACH ROW EXECUTE FUNCTION audit_reject_event()`);
    try {
      assert.equal((await sim()).status, 503);
      assert.deepEqual((await pool.query('SELECT seq, score FROM matches')).rows[0], before);
      assert.equal((await pool.query('SELECT * FROM ball_events WHERE seq > $1', [before.seq])).rowCount, 0);
      assert.equal((await pool.query('SELECT * FROM outbox_events WHERE seq > $1', [before.seq])).rowCount, 0);
      assert.equal(aFrames.at(-1), Number(before.seq));
      assert.equal(bFrames.at(-1), Number(before.seq));
    } finally {
      await pool.query('DROP TRIGGER audit_abort ON commentary; DROP FUNCTION audit_reject_event()');
    }
    assert.equal((await sim()).body.seq, Number(before.seq) + 1);
  });

  await t.test('Redis lease expires and a second owner can take over', async () => {
    const first = new RedisInfrastructure(env.REDIS_URL);
    const second = new RedisInfrastructure(env.REDIS_URL);
    await Promise.all([first.init(() => {}), second.init(() => {})]);
    try {
      assert.equal(await first.acquireSimulatorLease(160), true);
      assert.equal(await second.acquireSimulatorLease(160), false);
      await eventually(() => second.acquireSimulatorLease(500), 'Lease did not expire');
      assert.equal(await first.acquireSimulatorLease(200), false);
    } finally { await Promise.all([first.close(), second.close()]); }
  });

  await t.test('Redis interruption leaves a durable outbox and recovers without duplicate frames', async () => {
    await stopRedis();
    const result = await sim();
    const seq = result.body.seq;
    assert.equal(result.status, 202);
    assert.equal((await pool.query('SELECT published_at FROM outbox_events WHERE seq=$1', [seq])).rows[0].published_at, null);
    await eventually(() => bFrames.includes(seq), 'PostgreSQL did not backfill the missed fan-out');
    stopRedis = await startRedis(redisPort);
    await eventually(async () => (await pool.query('SELECT published_at FROM outbox_events WHERE seq=$1', [seq])).rows[0].published_at,
      'Outbox did not recover after Redis restart', 240);
    const next = (await sim(b)).body.seq;
    await eventually(() => aFrames.includes(next) && bFrames.includes(next), 'Live delivery did not resume');
    for (const frames of [aFrames, bFrames]) assert.deepEqual(frames, Array.from({ length: next }, (_, i) => i + 1));
  });

  await t.test('innings highlights survive a new PostgreSQL-backed process', async (sub) => {
    let summaries = [];
    for (let i = 0; i < 80 && !summaries.length; i++) {
      assert.equal((await sim()).status, 202);
      summaries = (await b.request('/api/matches/demo/summaries')).body.summaries;
    }
    assert.equal(summaries[0].highlights.length, 3);
    const restarted = await launch(sub, env);
    assert.deepEqual((await restarted.request('/api/matches/demo/summaries')).body.summaries, summaries);
  });
});
