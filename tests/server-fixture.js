import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { randomUUID } from 'node:crypto';

export const secret = 'ephemeral-test-signing-secret';
export const credentials = { email: 'operator@example.test', password: 'audit-admin-password' };

export async function launch(t, overrides = {}) {
  const dataDir = overrides.KRIKBUZZ_DATA_DIR || await mkdtemp(join(tmpdir(), 'krikbuzz-test-'));
  const child = spawn(process.execPath, ['apps/api/src/server.js'], { env: {
    ...process.env, PORT: '0', SIM_INTERVAL_MS: '0', KRIKBUZZ_DATA_DIR: dataDir,
    DATABASE_URL: '', REDIS_URL: '', LLM_API_KEY: '', GROQ_API_KEY: '', OPENROUTER_API_KEY: '', GEMINI_API_KEY: '',
    VAPID_PUBLIC_KEY: '', VAPID_PRIVATE_KEY: '',
    JWT_SECRET: secret, ADMIN_EMAIL: credentials.email, ADMIN_PASSWORD: credentials.password,
    ...overrides
  } });
  let errors = '';
  child.stderr.on('data', (chunk) => { errors = (errors + chunk).slice(-4000); });
  const closed = once(child, 'exit');
  const stop = async () => {
    if (child.exitCode === null && child.signalCode === null) child.kill();
    await closed;
  };
  t.after(async () => {
    await stop();
    if (!overrides.KRIKBUZZ_DATA_DIR) await rm(dataDir, { recursive: true, force: true });
  });
  const lines = createInterface({ input: child.stdout });
  const port = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Server did not start. ${errors}`)), 12_000);
    lines.on('line', (line) => {
      const value = line.match(/listening on http:\/\/localhost:(\d+)/)?.[1];
      if (value) { clearTimeout(timer); resolve(value); }
    });
    void closed.then(() => { clearTimeout(timer); reject(new Error(`Server stopped. ${errors}`)); });
  });
  const base = `http://127.0.0.1:${port}`;
  const request = async (path, body, token) => {
    const response = await fetch(base + path, {
      method: body === undefined ? 'GET' : 'POST', signal: AbortSignal.timeout(5000),
      headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body)
    });
    return { status: response.status, body: await response.json() };
  };
  const signup = (overrides = {}) => request('/api/auth/signup', {
    email: `${randomUUID()}@example.test`, password: 'test-fan-password', name: 'Audit Fan', ...overrides
  });
  return { base, dataDir, request, signup, stop };
}
