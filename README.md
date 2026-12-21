# Krikbuzz Live

Krikbuzz Live is a mobile-first live cricket match centre: a simulated match produces a delivery every 2.8 seconds, fans can replay missed balls over a native WebSocket, predict the next over, chat safely, and ask grounded questions about the current score.

## 60-second overview

- **Live centre:** high-contrast score, legal-ball overs, recent-ball chips, and a ball-by-ball feed.
- **Realtime:** native `/ws?matchId=demo&since=<seq>` with ordered replay, heartbeat cleanup, and duplicate protection in the browser.
- **Fan features:** signup/login, next-over predictions, deterministic leaderboard settlement, persistent chat, and moderation/rate limiting.
- **AI surface:** Ask the Match uses deterministic verified match tools with a safe refusal for unsupported questions. Commentary has an explicit fallback label.
- **Offline:** manifest, service worker shell caching, and last-known sequence storage.

## Run locally

```bash
npm install
cp .env.example .env
npm run dev
```

Open `http://localhost:5173` in development. The API runs on `http://localhost:3000`; `npm run build && npm start` serves the production bundle from the API. The local durable store is `data/krikbuzz.json` and is intentionally ignored from Git.

Required API contract:

```text
GET  /api/health
POST /api/auth/signup
POST /api/auth/login
GET  /api/matches
GET  /api/matches/:id/balls?since=<seq>
POST /api/matches/:id/predictions
GET  /api/matches/:id/leaderboard
GET  /api/matches/:id/chat
POST /api/matches/:id/chat
POST /api/matches/:id/ask
POST /api/matches/:id/simulate       (admin only)
WS   /ws?matchId=demo&since=<seq>
```

## Verification

```bash
npm test
npm run check
```

The engine tests cover legal-ball accounting, extras, buckets, and prediction scoring. Real local evidence is stored under `tests/load/results/`: 1 client/20 balls, 10 clients/20 balls, 50 clients/100 balls, and 100 clients/100 balls completed with zero missing, duplicate, or out-of-order events. The mandatory 50-client run measured p50 3ms, p95 6ms, p99 9ms, and max 21ms. A database-backed two-instance run verified identical ordered sequences on both WebSocket endpoints, and a restart run rehydrated 110 persisted balls.

Public deployment, external LLM credentials, real VAPID browser delivery, and HTTPS/WSS production evidence remain unverified or blocked by unavailable external accounts.

## Security and disclosure

Public signup always creates a `fan`. Passwords are bcrypt hashes, JWTs expire after seven days, emails are normalized, login attempts are rate limited, and admin simulation is server-authorized. Keep `JWT_SECRET`, admin credentials, and VAPID keys outside Git.

This application was AI-assisted. See [AI_USAGE_LOG.md](AI_USAGE_LOG.md) for an accurate record of assistance and [ARCHITECTURE.md](ARCHITECTURE.md) for implementation decisions.

## Known limitations

Without `DATABASE_URL` and `REDIS_URL`, local development uses the file-backed adapter. With those variables, the server initializes normalized PostgreSQL tables, transactional ball/outbox writes, Redis Pub/Sub, a simulator lease, and a distributed chat limiter. Web Push requires VAPID keys; the server returns a clear 503 when they are absent. No public deployment URL is supplied because no hosting account was authorized.
