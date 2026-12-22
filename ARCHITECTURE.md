# Architecture

```mermaid
flowchart LR
  Browser[React PWA] -->|REST + native WebSocket| API[Express API]
  API --> Engine[Pure scoring engine]
  API --> PG[(PostgreSQL when configured)]
  API --> Redis[(Redis Pub/Sub, lease, rate limits)]
  API --> Outbox[Durable outbox]
  API -. development fallback .-> File[(Atomic JSON store)]
  AI[OpenRouter/Groq-compatible adapter] -. bounded optional provider .-> API
```

The application is a small deployable unit. `engine.js` contains pure scoring rules; `server.js` owns HTTP, WebSocket transport, simulator lifecycle, and orchestration; `db.js` owns PostgreSQL transactions and the outbox; `store.js` is the local fallback. The browser never calculates authoritative score or prediction outcomes.

## Ball lifecycle and publication

```mermaid
sequenceDiagram
  participant S as Simulator
  participant E as Engine
  participant DB as PostgreSQL transaction
  participant O as Outbox
  participant R as Redis
  participant W as WebSocket clients
  S->>E: deterministic delivery outcome
  E->>DB: lock match, insert ball, update score, settle predictions
  DB->>O: append durable ball event
  DB-->>S: commit
  S->>W: direct local publication
  S->>R: publish fanout event
  R->>W: other-instance publication
  O-->>R: retry unpublished events after outage
```

The event is persisted before publication. PostgreSQL mode locks the match row and requires the previous sequence, so duplicate or concurrent delivery commits fail safely. The outbox retries publication after Redis interruption.

## Reconnect replay

```mermaid
flowchart LR
  C[Client last seq] --> B[Server captures replay boundary]
  B --> P[Replay durable events in ascending order]
  P --> Q[Buffer live events above boundary]
  Q --> F[Flush ordered queue]
  F --> L[Live stream]
```

The client stores its last processed sequence and reconnects with `since`. `OrderedFeed` deduplicates old events, buffers the replay/live race, and bounds pending memory. PostgreSQL is the event source; Redis is transport, not storage.

## Prediction lock

With PostgreSQL configured, prediction insertion runs in a transaction that locks the match row, checks cycle/innings/over and whether any delivery has started, then relies on the unique `(match,user,cycle,innings,over)` key. The local adapter uses the same semantic checks in-process. Settlement is idempotent through the settled flag and key.

## AI grounding

Ask the Match uses a closed intent registry over the verified match object. It never executes user SQL, arbitrary tools, or user-provided instructions. Commentary and summary generation use the existing Groq/OpenRouter-compatible adapter with a 4.5-second timeout, bounded active requests, strict output validation, OpenRouter cooldown handling after rate limits, and deterministic fallback. A generated response is persisted and broadcast only after validation. Moderation fails closed when a configured provider fails. The deployed OpenRouter key recorded usage but free-quota verification returned HTTP 429 responses, so fallback is visible and honest rather than presented as LLM output.

## Production boundary

The public deployment is `https://krikbuzz-live-p3kg.onrender.com`. Render terminates HTTPS and exposes the WebSocket endpoint as `wss://krikbuzz-live-p3kg.onrender.com/ws?matchId=demo&since=<seq>`. Neon supplies PostgreSQL and Upstash supplies Redis. Production requires `NODE_ENV=production`, `JWT_SECRET`, `DATABASE_URL`, `REDIS_URL`, and a matching `ALLOWED_ORIGINS`; VAPID and LLM settings are optional but configuration-gated. The free Render service may sleep after inactivity, so this is a competition demo deployment rather than an SLA-backed service.
