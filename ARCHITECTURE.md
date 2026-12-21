# Architecture

```mermaid
flowchart LR
  Browser[React PWA] -- REST + native WebSocket --> API[Express API / WebSocket hub]
  API --> Store[(PostgreSQL when DATABASE_URL is set)]
  API -. local fallback .-> FileStore[(JSON store)]
  Simulator[Deterministic simulator] --> API
  API --> Engine[Pure scoring engine]
  API --> Outbox[Broadcast boundary]
  Outbox --> Redis[Redis Pub/Sub when REDIS_URL is set]
```

The product is intentionally a small deployable unit. `apps/api/src/engine.js` contains the pure scoring rules; `server.js` owns HTTP, WebSocket transport, simulator lifecycle and domain orchestration; `db.js` owns PostgreSQL schema/transactions, while `store.js` is the no-service local fallback. The browser never calculates authoritative score or prediction outcomes.

## Ball lifecycle

1. The simulator chooses a deterministic outcome from the current sequence and cycle.
2. `applyDelivery` increments legal balls only for legal deliveries, rotates strike, and updates extras/boundaries.
3. The immutable event is appended to the durable match store before it is broadcast.
4. Connected clients receive `type: "ball"` with an increasing integer `seq` and a score snapshot.
5. Over completion settles each matching prediction once and broadcasts a leaderboard signal.

## Reconnect replay

The client saves its last processed sequence in local storage and reconnects with `since`. The server captures a replay boundary, sends all persisted balls in ascending sequence order through that boundary, then enters live delivery. Each browser ignores sequences at or below its last processed value. In a PostgreSQL/Redis deployment the same boundary becomes a transaction snapshot plus a durable outbox cursor; Redis remains transport, not storage.

## Prediction lock

Prediction uniqueness is enforced in-process by `(userId, cycle, innings, over)` in the current adapter. A production SQL adapter should make that a unique index and use a transaction that locks the match-cycle/over row before checking whether the first ball exists. Settlement uses the actual over bucket and is idempotent through the `settled` flag plus the unique prediction key.

## AI grounding

Ask the Match maps a controlled intent registry to verified values in the current match object. It never accepts SQL or arbitrary tool names. The current local adapter is deterministic and labels commentary as fallback. A provider adapter may be added behind a timeout/retry/circuit-breaker boundary without ever blocking simulator persistence.

## Production evolution

The current production path uses PostgreSQL tables for users, matches, ball events, predictions, chat, commentary, summaries, subscriptions, and an outbox, plus Redis for cross-instance Pub/Sub, simulator leasing, and atomic chat windows. Remaining production work is to deploy these services behind HTTPS/WSS, add match partitioning and reconnect jitter, and measure hosted capacity. The first likely bottlenecks at 100,000 fans are gateway file descriptors/network egress and reconnect storms—not the pure scoring engine.
