# Krikbuzz Live

Krikbuzz Live is a mobile-first live cricket match centre. It combines an authoritative scoring engine, durable event history, ordered WebSocket replay, fan predictions, moderated chat, grounded match questions, and an offline-capable PWA shell.

## Product tour

- Live scorecard with legal-ball overs, extras, wickets, recent balls, target, required run rate, and current bowler.
- Reconnect-safe native WebSocket feed with sequence cursors and durable replay.
- Signup/login, next-over predictions, settled leaderboard, chat, and innings analysis.
- Ask the Match answers only from a controlled registry of verified match facts.
- Service-worker shell caching and last-known sequence storage for offline/reconnect recovery.

![Desktop match centre](docs/screenshots/desktop.png)

![Mobile match centre](docs/screenshots/mobile.png)

## Run locally

```bash
npm install
cp .env.example .env
npm run dev
```

Open `http://localhost:5173`. The API runs on `http://localhost:3000`. For a production-style local run, use `npm run build && npm start`.

With no service URLs, development uses the atomic file adapter. With `DATABASE_URL` and `REDIS_URL`, the API uses PostgreSQL tables/transactions and Redis Pub/Sub, leases, and distributed rate limiting.

## Live release

- Live application: https://krikbuzz-live-p3kg.onrender.com
- Public repository: https://github.com/priyanshuuxx/krikbuzz-live
- Deployment uses Render, Neon PostgreSQL and Upstash Redis.
- The `demo` simulator emits an authoritative delivery every 2.8 seconds by default.

Render free-tier services can sleep after inactivity, so the first request after a sleep may take longer than a warm request. PostgreSQL and Redis hold durable application state; local filesystem state is only a development fallback.

## Verification evidence

The final API/infrastructure run passed 100 tests: API line coverage 88.89%, branch coverage 78.73%, and function coverage 83.82%. A separate regression run passed 93 tests. The suite covers scoring, auth, prediction concurrency, moderation, grounded Ask, WebSocket replay, provider adapters, PostgreSQL/Redis infrastructure, restart hydration, and browser flows.

The final 50-client/100-ball load run opened 50/50 connections and observed 5,000 client-ball deliveries with zero missing, duplicate, or out-of-order events: p50 5ms, p95 8ms, p99 9ms, max 24ms, completed in 4.116s. Derived throughput was 1,215 client-ball deliveries/second; `/usr/bin/time -l` reported 149,307,392 bytes maximum resident set size for the harness process. These are local synthetic measurements, not hosted capacity results. Raw results are under `tests/load/results/`.

The latest public 50-client run received 250/250 events with zero missing, duplicate, or out-of-order events. Public delivery-to-client latency was p50 1,360ms, p95 4,873ms, p99 5,054ms and maximum 5,069ms, with 0% within one second. The first post-baseline delivery showed free-tier wake-up/persistence delay; this is the relevant hosted evidence and does not claim the organizer’s one-second target passed.

Useful commands:

```bash
npm test
npm run test:coverage:infra
npm run test:browser
npm run check
npm run lint
npm audit --omit=dev --audit-level=high
```

## Architecture

```mermaid
flowchart LR
  Browser[React PWA] -->|REST + native WebSocket| API[Express API]
  API --> Engine[Pure scoring engine]
  API --> PG[(PostgreSQL)]
  API --> Redis[(Redis Pub/Sub + leases)]
  API --> Outbox[Durable outbox]
  API -. local fallback .-> File[(Atomic JSON store)]
```

See [ARCHITECTURE.md](ARCHITECTURE.md), [TESTING.md](TESTING.md), [LOAD_EVIDENCE.md](docs/LOAD_EVIDENCE.md), [DEMO_GUIDE.md](DEMO_GUIDE.md), [REQUIREMENTS_MATRIX.md](REQUIREMENTS_MATRIX.md), and [FINAL_AUDIT.md](FINAL_AUDIT.md).

## AI and verification boundary

The deployed service has an OpenRouter-compatible provider configured when the existing quota permits. Provider output is strictly validated and stored with `generated: true`; when the provider is unavailable, rate-limited, times out, or returns invalid output, the service stores clearly labeled `deterministic-fallback` commentary instead. The current free quota does not guarantee an LLM response for every continuously generated delivery, so the project does not claim complete M6 AI-commentary compliance under quota exhaustion.

Grounded Ask answers are produced from the controlled match-facts registry. Moderation fails closed on provider failure, and deterministic safety filtering supplements the provider. Push delivery remains configuration-gated and has not been claimed as browser-verified.

See [ARCHITECTURE.md](ARCHITECTURE.md), [AI_USAGE_LOG.md](AI_USAGE_LOG.md), [WALKTHROUGH_GUIDE.md](WALKTHROUGH_GUIDE.md), [SECURITY.md](SECURITY.md), and [SUBMISSION_CHECKLIST.md](SUBMISSION_CHECKLIST.md).
