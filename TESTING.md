# Testing and evidence

## Final commands

| Command | Result |
|---|---|
| `npm test` | 93 passed, 0 failed when run with loopback permission |
| `npm run test:coverage:infra` | 100 passed; 88.89% line, 78.73% branch, 83.82% function coverage |
| `npm run test:infra` | 7 passed; PostgreSQL, Redis, two API instances, lease expiry, rollback, and outbox recovery |
| `npm run test:browser` | Earlier recorded run: 9 passed; current rerun blocked because Playwright Chromium was absent and its download timed out |
| `npm run check` | syntax checks and Vite build passed |
| `npm run lint` | passed |
| `npm audit --omit=dev --audit-level=high` | 0 production vulnerabilities |

## Load evidence

The final 50-client/100-ball run opened 50/50 connections and produced 5,000 client-ball deliveries with zero missing, duplicate, or out-of-order events. Latency was p50 5ms, p95 8ms, p99 9ms, and max 24ms; the run completed in 4.116s. Derived throughput was 1,215 client-ball deliveries/second. `/usr/bin/time -l` reported 149,307,392 bytes maximum resident set size for the harness process. The reproducible harness is `tests/load/harness.js`; raw summaries are in `tests/load/results/`.

The infrastructure suite also verified Redis Pub/Sub fanout across two API instances, concurrent prediction uniqueness, PostgreSQL trigger rollback, simulator lease expiry, Redis outage/outbox recovery, and summary hydration after restart.

## Browser evidence

An earlier recorded Playwright run exercised live score updates, every required viewport for horizontal overflow, keyboard tabs and dialog focus, signup, predictions, chat, voice-input fallback, Ask the Match, prediction history, reconnect from a sequence cursor, offline reload, and loading/error/empty states. The current rerun could not start because the local Chromium binary was missing and the external download timed out. A native push permission attempt previously reported `Registration failed - permission denied`; actual browser push delivery remains environment-blocked.

## Coverage focus

The strongest coverage is in the pure engine, ordered realtime feed, local store, database transaction paths, auth/rate limits, and user-facing browser flows. External provider calls are tested with deterministic mock adapters; no external model credential was available for a live provider call.
