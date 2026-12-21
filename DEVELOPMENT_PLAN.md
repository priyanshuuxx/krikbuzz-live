# Development plan and release status

## Completed

- Mobile-first live match centre and editorial visual system.
- Correct legal-ball scoring, extras, strike rotation, wickets, innings transitions, target, and prediction settlement.
- Durable local adapter plus PostgreSQL schema and transactional ball/outbox writes.
- Redis Pub/Sub fanout, simulator lease, distributed chat limiting, and recovery behavior.
- Ordered WebSocket replay, reconnect cursors, bounded buffers, heartbeat cleanup, and client gap handling.
- Signup/login, authorization, predictions, leaderboard/history, moderated chat, grounded Ask, commentary, and summaries.
- Service-worker shell cache, offline cursor recovery, responsive layouts, accessibility keyboard flows, and browser tests.
- CI, security documentation, audit checklist, screenshots, load evidence, and recruiter-facing demo material.

## Evidence complete

- 100 API/infrastructure tests passed with 88.89% line, 78.73% branch, and 83.82% function coverage; a separate regression run passed 93 tests.
- 50-client/100-ball load passed with zero missing, duplicate, or out-of-order events.
- PostgreSQL/Redis two-instance and restart/recovery scenarios passed locally.
- An earlier browser run passed 9 scenarios; the current rerun is blocked by a missing Playwright browser binary and timed-out download.

## External release blockers

- No hosting account or deployment credentials were supplied, so HTTPS/WSS production verification is pending.
- No external LLM key was supplied, so provider calls are adapter-tested but not live-verified.
- Browser push permission was denied in the test environment; VAPID delivery is not claimed.
- A five-day hosted history cannot be evidenced until a hosted deployment exists.
