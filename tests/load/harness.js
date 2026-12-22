#!/usr/bin/env node

import fs from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(SCRIPT_DIR, '../..');
const RESULTS_DIR = path.resolve(SCRIPT_DIR, 'results');
const RUN_ID = new Date().toISOString().replace(/[:.]/g, '-');
const RAW_RESULT_PATH = path.join(RESULTS_DIR, `raw-${RUN_ID}.json`);
const SUMMARY_RESULT_PATH = path.join(RESULTS_DIR, `summary-${RUN_ID}.json`);

function positiveInteger(name, fallback) {
  const value = process.env[name] ?? String(fallback);
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 1) throw new Error(`${name} must be a positive integer; received ${JSON.stringify(value)}`);
  return parsed;
}

function nonNegativeInteger(name, fallback) {
  const value = process.env[name] ?? String(fallback);
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 0) throw new Error(`${name} must be a non-negative integer; received ${JSON.stringify(value)}`);
  return parsed;
}

function milliseconds(name, fallback) {
  const value = process.env[name] ?? String(fallback);
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 1) throw new Error(`${name} must be a positive number; received ${JSON.stringify(value)}`);
  return parsed;
}

function round(value) {
  return Number(value.toFixed(3));
}

function percentile(values, fraction) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return round(sorted[Math.max(0, Math.ceil(sorted.length * fraction) - 1)]);
}

function latencyStats(values) {
  if (!values.length) return { count: 0, p50: null, p95: null, p99: null, max: null };
  return {
    count: values.length,
    p50: percentile(values, 0.50),
    p95: percentile(values, 0.95),
    p99: percentile(values, 0.99),
    max: round(Math.max(...values)),
  };
}

function httpUrl(baseUrl, pathname) {
  const url = new URL(pathname, baseUrl);
  if (!['http:', 'https:'].includes(url.protocol)) throw new Error(`BASE_URL must use http:// or https://; received ${baseUrl}`);
  return url;
}

function wsUrl(baseUrl, matchId, since) {
  const url = httpUrl(baseUrl, '/ws');
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
  url.searchParams.set('matchId', matchId);
  url.searchParams.set('since', String(since));
  return url;
}

async function fetchJson(url, label) {
  let response;
  try {
    response = await fetch(url);
  } catch (error) {
    throw new Error(`${label} could not reach ${url}: ${error.message}`);
  }
  const text = await response.text();
  let body;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = { raw: text };
  }
  if (!response.ok) throw new Error(`${label} returned HTTP ${response.status}: ${JSON.stringify(body)}`);
  return body;
}

function emptyClient(index) {
  return {
    clientId: `client-${String(index + 1).padStart(4, '0')}`,
    index,
    opened: false,
    closed: false,
    openAt: null,
    closeAt: null,
    error: null,
    messages: 0,
    rawEvents: [],
    ballSeqs: [],
    ballBySeq: new Map(),
    seenSeqs: new Set(),
    duplicateSeqs: new Set(),
    outOfOrderSeqs: new Set(),
    lastBallSeq: null,
    hasTargetEnd: false,
    socket: null,
  };
}

function serialiseClient(client, expectedSeqs) {
  const observed = new Set(client.ballBySeq.keys());
  const missingSeqs = expectedSeqs.filter((seq) => !observed.has(seq));
  const balls = [...client.ballBySeq.values()].sort((a, b) => a.seq - b.seq);
  return {
    clientId: client.clientId,
    index: client.index,
    opened: client.opened,
    closed: client.closed,
    openAt: client.openAt,
    closeAt: client.closeAt,
    error: client.error,
    messages: client.messages,
    receivedBallCount: client.ballSeqs.length,
    uniqueBallCount: client.seenSeqs.size,
    duplicateEvents: client.ballSeqs.length - client.seenSeqs.size,
    duplicateSeqs: [...client.duplicateSeqs].sort((a, b) => a - b),
    outOfOrderEvents: client.outOfOrderSeqs.size,
    outOfOrderSeqs: [...client.outOfOrderSeqs].sort((a, b) => a - b),
    missingEvents: missingSeqs.length,
    missingSeqs,
    balls,
    latency: latencyStats(balls.flatMap((ball) => ball.latencyMs == null ? [] : [ball.latencyMs])),
  };
}

async function writeResults(raw, summary) {
  await fs.mkdir(RESULTS_DIR, { recursive: true });
  await fs.writeFile(RAW_RESULT_PATH, `${JSON.stringify(raw, null, 2)}\n`, 'utf8');
  await fs.writeFile(SUMMARY_RESULT_PATH, `${JSON.stringify(summary, null, 2)}\n`, 'utf8');
}

async function main() {
  const baseUrl = process.env.BASE_URL || 'http://127.0.0.1:3000';
  const matchId = process.env.MATCH_ID || 'demo';
  const clientsRequested = positiveInteger('CLIENTS', 10);
  const ballsRequested = positiveInteger('BALLS', 5);
  const connectTimeoutMs = milliseconds('CONNECT_TIMEOUT_MS', 5000);
  const runTimeoutMs = milliseconds('RUN_TIMEOUT_MS', Math.max(30_000, ballsRequested * 4_000 + 10_000));
  const explicitSince = process.env.SINCE == null ? null : nonNegativeInteger('SINCE', 0);
  const startedAt = new Date().toISOString();
  const startedEpochMs = Date.now();
  const raw = {
    runId: RUN_ID,
    status: 'running',
    startedAt,
    config: {
      baseUrl,
      matchId,
      clients: clientsRequested,
      balls: ballsRequested,
      since: explicitSince,
      connectTimeoutMs,
      runTimeoutMs,
      websocketPath: '/ws',
    },
    preflight: {},
    events: [],
  };

  let summary;
  let clients = [];
  let runError = null;
  try {
    const healthUrl = httpUrl(baseUrl, '/api/health');
    raw.preflight.health = await fetchJson(healthUrl, 'Health check');

    let baselineMatch = null;
    let since = explicitSince;
    if (since == null) {
      baselineMatch = await fetchJson(httpUrl(baseUrl, `/api/matches/${encodeURIComponent(matchId)}`), 'Match snapshot');
      if (!Number.isInteger(baselineMatch?.seq) || baselineMatch.seq < 0) {
        throw new Error(`Match snapshot did not provide a usable integer seq for ${matchId}; refusing to invent a since cursor`);
      }
      since = baselineMatch.seq;
    }
    raw.preflight.match = {
      id: baselineMatch?.id ?? matchId,
      seqAtBaseline: since,
      status: baselineMatch?.status ?? null,
      simulated: baselineMatch?.simulated ?? null,
      dataLabel: baselineMatch?.simulated === true ? 'SIMULATED' : 'UNVERIFIED',
    };
    raw.config.since = since;
    raw.config.expectedSeqStart = since + 1;
    raw.config.expectedSeqEnd = since + ballsRequested;
    const expectedSeqs = Array.from({ length: ballsRequested }, (_, index) => since + index + 1);
    const targetEndSeq = since + ballsRequested;
    const socketUrl = wsUrl(baseUrl, matchId, since).toString();
    raw.config.websocketUrl = socketUrl;

    let resolveRun;
    const completion = new Promise((resolve) => { resolveRun = resolve; });
    let settled = false;
    const finish = (status, error = null) => {
      if (settled) return;
      settled = true;
      runError = error;
      raw.status = status;
      resolveRun();
    };
    const maybeFinish = () => {
      if (clients.length === clientsRequested && clients.every((client) => client.hasTargetEnd)) finish('completed');
    };

    const attachClient = (client) => {
      const socket = new WebSocket(socketUrl, { headers: { Origin: new URL(baseUrl).origin } });
      client.socket = socket;
      const connectTimer = setTimeout(() => {
        if (!client.opened && !settled) {
          client.error = `WebSocket did not open within ${connectTimeoutMs}ms`;
          finish('failed', new Error(`${client.clientId}: ${client.error}`));
          socket.terminate();
        }
      }, connectTimeoutMs);

      socket.on('open', () => {
        clearTimeout(connectTimer);
        client.opened = true;
        client.openAt = new Date().toISOString();
      });
      socket.on('message', (data) => {
        const receivedEpochMs = Date.now();
        const receivedAt = new Date(receivedEpochMs).toISOString();
        const rawData = Buffer.isBuffer(data) ? data.toString('utf8') : String(data);
        let message = null;
        let parseError = null;
        try {
          message = JSON.parse(rawData);
        } catch (error) {
          parseError = error.message;
        }
        client.messages += 1;
        const event = {
          clientId: client.clientId,
          receivedAt,
          receivedEpochMs,
          type: message?.type ?? null,
          seq: Number.isInteger(message?.seq) ? message.seq : null,
          raw: rawData,
        };
        if (parseError) event.parseError = parseError;
        client.rawEvents.push(event);
        raw.events.push(event);

        if (message?.type !== 'ball' || !Number.isInteger(message.seq)) return;
        const seq = message.seq;
        client.ballSeqs.push(seq);
        if (client.seenSeqs.has(seq)) client.duplicateSeqs.add(seq);
        client.seenSeqs.add(seq);
        if (client.lastBallSeq != null && seq < client.lastBallSeq) client.outOfOrderSeqs.add(seq);
        client.lastBallSeq = seq;

        if (seq > since && seq <= targetEndSeq && !client.ballBySeq.has(seq)) {
          const serverEpochMs = Date.parse(message.timestamp);
          const latencyMs = Number.isFinite(serverEpochMs) ? round(receivedEpochMs - serverEpochMs) : null;
          client.ballBySeq.set(seq, {
            seq,
            serverTimestamp: message.timestamp ?? null,
            receivedAt,
            receivedEpochMs,
            latencyMs,
          });
        }
        if (seq === targetEndSeq) {
          client.hasTargetEnd = true;
          maybeFinish();
        }
      });
      socket.on('error', (error) => {
        client.error = error.message;
        if (!settled) finish('failed', new Error(`${client.clientId}: WebSocket error: ${error.message}`));
      });
      socket.on('close', () => {
        clearTimeout(connectTimer);
        client.closed = true;
        client.closeAt = new Date().toISOString();
        if (!settled && !client.hasTargetEnd) finish('failed', new Error(`${client.clientId}: WebSocket closed before target sequence ${targetEndSeq}`));
      });
    };

    clients = Array.from({ length: clientsRequested }, (_, index) => emptyClient(index));
    for (const client of clients) attachClient(client);
    const runTimer = setTimeout(() => {
      const incomplete = clients.filter((client) => !client.hasTargetEnd).map((client) => client.clientId);
      finish('failed', new Error(`Timed out after ${runTimeoutMs}ms before all clients observed target sequence ${targetEndSeq}; incomplete clients: ${incomplete.join(', ') || 'none'}`));
    }, runTimeoutMs);
    await completion;
    clearTimeout(runTimer);
    for (const client of clients) {
      if (client.socket && client.socket.readyState === WebSocket.OPEN) client.socket.close(1000, 'load test complete');
      else if (client.socket && client.socket.readyState < WebSocket.CLOSING) client.socket.terminate();
    }

    const serialisedClients = clients.map((client) => serialiseClient(client, expectedSeqs));
    const allMeasurements = serialisedClients.flatMap((client) => client.balls.flatMap((ball) => ball.latencyMs == null ? [] : [ball.latencyMs]));
    const duplicateEvents = serialisedClients.reduce((sum, client) => sum + client.duplicateEvents, 0);
    const outOfOrderEvents = serialisedClients.reduce((sum, client) => sum + client.outOfOrderEvents, 0);
    const missingEvents = serialisedClients.reduce((sum, client) => sum + client.missingEvents, 0);
    summary = {
      runId: RUN_ID,
      status: raw.status,
      startedAt,
      endedAt: new Date().toISOString(),
      durationMs: Date.now() - startedEpochMs,
      config: raw.config,
      preflight: raw.preflight,
      expected: {
        sequenceStart: since + 1,
        sequenceEnd: targetEndSeq,
        ballCount: ballsRequested,
        clients: clientsRequested,
      },
      latencyDefinition: 'receivedEpochMs minus Date.parse(ball.timestamp); null when the server timestamp is invalid',
      observed: {
        completeClients: serialisedClients.filter((client) => client.balls.some((ball) => ball.seq === targetEndSeq)).length,
        missingEvents,
        duplicateEvents,
        outOfOrderEvents,
        latency: latencyStats(allMeasurements),
      },
      clients: serialisedClients,
      error: runError?.message ?? null,
      resultFiles: {
        raw: path.relative(REPO_ROOT, RAW_RESULT_PATH),
        summary: path.relative(REPO_ROOT, SUMMARY_RESULT_PATH),
      },
    };
  } catch (error) {
    runError = error;
    raw.status = 'failed';
    raw.error = error.message;
    summary = {
      runId: RUN_ID,
      status: 'failed',
      startedAt,
      endedAt: new Date().toISOString(),
      config: raw.config,
      preflight: raw.preflight,
      observed: null,
      clients: clients.map((client) => serialiseClient(client, [])),
      error: error.message,
      resultFiles: {
        raw: path.relative(REPO_ROOT, RAW_RESULT_PATH),
        summary: path.relative(REPO_ROOT, SUMMARY_RESULT_PATH),
      },
    };
  } finally {
    raw.status = summary?.status ?? raw.status;
    raw.endedAt = new Date().toISOString();
    raw.error = summary?.error ?? null;
    raw.clients = clients.map((client) => serialiseClient(client, raw.config.expectedSeqStart == null ? [] : Array.from({ length: ballsRequested }, (_, index) => raw.config.expectedSeqStart + index)));
    await writeResults(raw, summary ?? {
      runId: RUN_ID,
      status: 'failed',
      error: 'Harness failed before a summary could be created',
      resultFiles: { raw: path.relative(REPO_ROOT, RAW_RESULT_PATH), summary: path.relative(REPO_ROOT, SUMMARY_RESULT_PATH) },
    });
  }

  console.log(JSON.stringify({ status: summary.status, summary: SUMMARY_RESULT_PATH, raw: RAW_RESULT_PATH, error: summary.error ?? null }, null, 2));
  if (summary.status !== 'completed') process.exitCode = 1;
}

main().catch(async (error) => {
  const fallback = {
    runId: RUN_ID,
    status: 'failed',
    endedAt: new Date().toISOString(),
    error: `Unrecoverable harness error: ${error.message}`,
    resultFiles: { raw: path.relative(REPO_ROOT, RAW_RESULT_PATH), summary: path.relative(REPO_ROOT, SUMMARY_RESULT_PATH) },
  };
  try {
    await writeResults({ ...fallback, events: [] }, fallback);
  } catch (writeError) {
    console.error(`Failed to write load-test failure artifacts: ${writeError.message}`);
  }
  console.error(fallback.error);
  process.exitCode = 1;
});
