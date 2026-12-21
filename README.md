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

The engine tests cover legal-ball accounting, extras, buckets, and prediction scoring. The server is designed to be exercised with a standard `ws` client and the exact endpoints above. A public deployment, external Redis/PostgreSQL, 50-client load result, and actual VAPID provider are not claimed in this local submission because credentials and hosting were not available.

## Security and disclosure

Public signup always creates a `fan`. Passwords are bcrypt hashes, JWTs expire after seven days, emails are normalized, login attempts are rate limited, and admin simulation is server-authorized. Keep `JWT_SECRET`, admin credentials, and VAPID keys outside Git.

This application was AI-assisted. See [AI_USAGE_LOG.md](AI_USAGE_LOG.md) for an accurate record of assistance and [ARCHITECTURE.md](ARCHITECTURE.md) for implementation decisions.

## Known limitations

The local implementation uses a file-backed durable store rather than PostgreSQL and an in-process broadcast set rather than Redis Pub/Sub. The interfaces are intentionally small so those infrastructure adapters can be substituted for production hosting. Web Push subscription delivery returns a clear 501 until VAPID keys and a push provider are configured. No public deployment URL is supplied because no hosting account was authorized.
