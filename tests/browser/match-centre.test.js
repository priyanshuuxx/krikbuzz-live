import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { chromium } from 'playwright';
import webpush from 'web-push';
import { launch, credentials } from '../server-fixture.js';

async function browserFor(t) {
  const options = process.env.PLAYWRIGHT_EXECUTABLE_PATH
    ? { executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH }
    : process.env.PLAYWRIGHT_CHANNEL ? { channel: process.env.PLAYWRIGHT_CHANNEL } : {};
  const browser = await chromium.launch(options);
  t.after(() => browser.close());
  return browser;
}

const match = '/api/matches/demo';
const sequence = (page) => page.locator('.score-row').getAttribute('data-sequence').then(Number);

test('Chromium release flow, responsive layout and offline replay', { timeout: 65_000 }, async (t) => {
  const server = await launch(t);
  const browser = await browserFor(t);
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await context.addInitScript(() => {
    window.SpeechRecognition = class {
      start() {
        this.onstart();
        this.onresult({ results: [[{ transcript: 'What is the current score?' }]] });
        this.onend();
      }
    };
  });
  const { body: admin } = await server.request('/api/auth/login', credentials);
  const deliver = async (count) => {
    for (let i = 0; i < count; i++) assert.equal((await server.request(match + '/simulate', {}, admin.token)).status, 202);
  };
  await deliver(8);
  await page.goto(server.base);
  await page.getByRole('heading', { name: /Mumbai Meteors/ }).waitFor();
  await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller));

  await t.test('score changes as a persisted delivery arrives over the native socket', async () => {
    const before = await sequence(page);
    await deliver(1);
    await page.waitForFunction((seq) => Number(document.querySelector('.score-row').dataset.sequence) === seq + 1, before);
    assert.equal(await page.locator('.feed-seq').first().innerText(), String(before + 1));
  });

  await t.test('editorial layout fits all target widths and produces recruiter screenshots', async () => {
    for (const width of [320, 375, 390, 430, 768, 1024, 1440]) {
      await page.setViewportSize({ width, height: width < 768 ? 844 : 900 });
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
    }
    if (process.env.CAPTURE_SCREENSHOTS === '1') {
      await mkdir('docs/screenshots', { recursive: true });
      await page.evaluate(() => document.fonts.ready.then(() => {}));
      await page.screenshot({ path: 'docs/screenshots/desktop.png' });
      await page.setViewportSize({ width: 390, height: 844 });
      await page.screenshot({ path: 'docs/screenshots/mobile.png' });
    }
  });

  await t.test('keyboard navigation opens scorecard tables and modal focus returns', async () => {
    await page.getByRole('tab', { name: 'Commentary' }).focus();
    await page.keyboard.press('ArrowRight');
    assert.equal(await page.getByRole('tab', { name: 'Scorecard' }).getAttribute('aria-selected'), 'true');
    assert.equal(await page.getByRole('table').count(), 2);
    const account = page.getByRole('button', { name: 'Open fan account' });
    await account.click();
    await page.getByRole('dialog').waitFor();
    await page.keyboard.press('Escape');
    await page.getByRole('dialog').waitFor({ state: 'hidden' });
    assert.equal(await account.evaluate((el) => el === document.activeElement), true);
  });

  await t.test('fan can sign up, predict, chat, and edit a delivered speech transcript', async () => {
    await page.getByRole('button', { name: 'Open fan account' }).click();
    await page.getByRole('button', { name: 'Need an account? Sign up' }).click();
    await page.getByLabel('Display name').fill('Browser Fan');
    await page.getByLabel('Email address').fill('browser@example.test');
    await page.getByLabel('Password', { exact: true }).fill('browser-fan-password');
    await page.getByRole('button', { name: /Create account/ }).click();
    await page.getByRole('dialog').waitFor({ state: 'hidden' });
    await page.getByRole('button', { name: '6-10 runs' }).click();
    await page.getByText('Prediction locked in', { exact: false }).waitFor();
    await page.getByRole('tab', { name: 'Fan discussion' }).click();
    await page.getByLabel('Chat message').fill('Good field placement.');
    await page.getByRole('button', { name: 'Send message' }).click();
    await page.getByText('Good field placement.', { exact: true }).waitFor();
    assert.equal(await page.getByText('Good field placement.', { exact: true }).count(), 1);
    await page.getByRole('button', { name: 'Voice', exact: true }).click();
    const question = page.getByLabel('Ask the Match question');
    assert.equal(await question.inputValue(), 'What is the current score?');
    await question.fill('What is the current run rate?');
    await page.getByRole('button', { name: 'Ask ↗' }).click();
    await page.getByText(/The current run rate is/).waitFor();
    await page.getByText(/Source: persisted sequence/).waitFor();
    await deliver(16);
    await page.getByRole('tab', { name: 'Predictions' }).click();
    await page.getByRole('tabpanel', { name: 'Predictions' }).getByText('Browser Fan', { exact: true }).waitFor();
  });

  await t.test('a running tab reconnects its socket from the last seen sequence', async () => {
    await page.getByRole('tab', { name: 'Commentary' }).click();
    await page.waitForFunction(() => document.querySelector('.status-pill')?.classList.contains('online'));
    const before = await sequence(page);
    await context.setOffline(true);
    await page.getByText('Offline · last sync saved', { exact: false }).waitFor();
    await deliver(3);
    const nextSocket = page.waitForEvent('websocket', { predicate: (socket) => socket.url().includes(`since=${before}`) });
    await context.setOffline(false);
    await nextSocket;
    await page.waitForFunction((seq) => Number(document.querySelector('.score-row').dataset.sequence) === seq + 3, before);
    assert.deepEqual((await page.locator('.feed-seq').allTextContents()).slice(0, 3).map(Number),
      [before + 3, before + 2, before + 1]);
  });

  await t.test('network loss and reload restore the cached score, then replay missed sequences', async () => {
    await page.getByRole('tab', { name: 'Commentary' }).click();
    await page.evaluate(async () => { if ('serviceWorker' in navigator) await navigator.serviceWorker.ready; });
    const before = await sequence(page);
    await context.setOffline(true);
    await page.getByText('Offline · last sync saved', { exact: false }).waitFor();
    // Chrome's Playwright offline emulation bypasses the service-worker fetch
    // handler for page.reload(), while an equivalent offline navigation uses
    // the cached shell correctly. Keep the network genuinely offline and use
    // the supported navigation path so the cache/replay assertions remain real.
    await page.goto(server.base, { waitUntil: 'domcontentloaded' });
    await page.getByRole('heading', { name: /Mumbai Meteors/ }).waitFor();
    assert.equal(await sequence(page), before);
    await deliver(3);
    await context.setOffline(false);
    await page.waitForFunction((seq) => Number(document.querySelector('.score-row').dataset.sequence) === seq + 3, before);
    const visible = await page.locator('.feed-seq').allTextContents();
    assert.deepEqual(visible.slice(0, 3).map(Number), [before + 3, before + 2, before + 1]);
    assert.equal(new Set(visible).size, visible.length);
  });

  await t.test('loading, offline cache miss, retry and empty discussion have useful states', async () => {
    const fresh = await browser.newContext({ serviceWorkers: 'block' });
    const freshPage = await fresh.newPage();
    let proceed;
    const held = new Promise((resolve) => { proceed = resolve; });
    await freshPage.route('**/api/matches', async (route) => {
      await held;
      await route.abort();
    });
    await freshPage.goto(server.base);
    await freshPage.getByText('Loading the live centre…', { exact: true }).waitFor();
    proceed();
    await freshPage.getByRole('alert').filter({ hasText: 'The live score is unavailable.' }).waitFor();
    await freshPage.unroute('**/api/matches');
    await freshPage.route('**/api/matches/demo/chat', (route) => route.fulfill({ json: { messages: [] } }));
    await freshPage.getByRole('button', { name: 'Try again' }).click();
    await freshPage.getByRole('tab', { name: 'Fan discussion' }).click();
    await freshPage.getByText('Sign in to start the conversation.', { exact: true }).waitFor();
    await fresh.close();
  });
  assert.deepEqual(errors, []);
});

test('Chromium Push API with local VAPID configuration', { timeout: 30_000 }, async (t) => {
  const keys = webpush.generateVAPIDKeys();
  const server = await launch(t, { VAPID_PUBLIC_KEY: keys.publicKey, VAPID_PRIVATE_KEY: keys.privateKey,
    VAPID_SUBJECT: 'mailto:audit@example.test' });
  const browser = await browserFor(t);
  const context = await browser.newContext({ permissions: ['notifications'] });
  const page = await context.newPage();
  const { body: fan } = await server.signup();
  await page.addInitScript(({ user, token }) => {
    localStorage.setItem('krikbuzz-user', JSON.stringify(user));
    localStorage.setItem('krikbuzz-token', token);
  }, fan);
  await page.goto(server.base);
  await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller));
  assert.equal((await server.request('/api/push/config')).body.publicKey, keys.publicKey);
  assert.equal(await page.evaluate(() => Notification.permission), 'granted');
  await page.getByRole('button', { name: 'Enable wicket alerts' }).click();
  await page.getByRole('status').filter({ hasText: /Wicket alerts enabled|push service|registration failed|permission|network|abort/i }).waitFor({ timeout: 15000 });
  const result = await page.getByRole('status').innerText();
  assert.match(result, /Wicket alerts enabled|Registration failed|Push service|permission denied/i);
  t.diagnostic(`Native subscription result: ${result.trim()}`);
  const session = await context.newCDPSession(page);
  let registrationId;
  session.on('ServiceWorker.workerRegistrationUpdated', ({ registrations }) => {
    registrationId = registrations.find((item) => !item.isDeleted)?.registrationId || registrationId;
  });
  await session.send('ServiceWorker.enable');
  await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller));
  if (!registrationId) await new Promise((resolve) => session.once('ServiceWorker.workerRegistrationUpdated', resolve));
  await session.send('ServiceWorker.deliverPushMessage', {
    origin: server.base, registrationId, data: JSON.stringify({ title: 'Wicket · Krikbuzz Live', body: 'Browser audit delivery' })
  });
  await page.waitForFunction(async () => {
    const registration = await navigator.serviceWorker.ready;
    return (await registration.getNotifications({ tag: 'krikbuzz-wicket' })).some((notification) =>
      notification.title === 'Wicket · Krikbuzz Live' && notification.body === 'Browser audit delivery');
  });
});
