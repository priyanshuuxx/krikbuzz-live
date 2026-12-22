# Krikbuzz Live walkthrough guide

## 60-second introduction

“Krikbuzz Live is a mobile-first realtime cricket match centre. The server owns the scoring engine, persists every authoritative ball in PostgreSQL, and broadcasts ordered events over WebSockets. Redis provides cross-instance pub/sub, simulator leasing and distributed rate limiting. Fans can predict the next over, chat safely, ask grounded match questions and reconnect from their last sequence. AI commentary is asynchronous and validated, with an explicitly labeled deterministic fallback when the existing OpenRouter free quota is exhausted. The strongest remaining limitations are free-tier latency, AI quota, production push configuration and offline cold reload.”

## Problem and solution

The problem is not just displaying a score: every connected fan must see the same authoritative delivery, a reconnecting fan must recover the missing sequence, and user-facing AI must not invent match facts. Krikbuzz solves this with a pure scoring engine, transactional persistence, sequence-based replay, Redis coordination, a controlled Ask registry, and asynchronous AI work that never blocks the scoreboard.

## System architecture

The browser is a React PWA. It calls the Express API for snapshots and mutations, then opens `/ws?matchId=demo&since=<last-sequence>`. `server.js` orchestrates routes, auth, the simulator and WebSocket lifecycle. `engine.js` calculates cricket state. `db.js` owns PostgreSQL transactions, replay queries and the outbox. `redis.js` owns pub/sub, the simulator lease and distributed limits. `realtime.js` provides the ordered replay/live buffer used by tests and the browser model. Render hosts the Node application; Neon is PostgreSQL; Upstash is Redis.

## Folder structure

```text
apps/api/src/engine.js       pure scoring and prediction rules
apps/api/src/server.js       Express routes, simulator and WebSocket hub
apps/api/src/db.js           PostgreSQL schema, transactions and outbox
apps/api/src/redis.js        Redis pub/sub, lease and rate limits
apps/api/src/realtime.js     ordered replay/live feed behavior
apps/api/src/ai.js           provider adapter, validation and fallback
apps/web/src/main.jsx        React state, UI actions and socket client
apps/web/public/sw.js        PWA shell, asset and push handling
tests/                       contract, behavior, engine, provider and browser tests
```

## Database relationships

`matches` stores the current aggregate and sequence. `ball_events` stores the immutable replay history and references a match. `predictions` references a match and user and has a uniqueness constraint over match/user/cycle/innings/over. `chat_messages` references a match and user. `commentary` is keyed by match and sequence. `innings_summaries` is unique per match/cycle/innings. `push_subscriptions` references users and deduplicates endpoint values. `outbox_events` stores publication work for committed balls.

## End-to-end delivery flow

The simulator acquires the Redis lease, reads the current match state, calls `nextOutcome` and `scoreDelivery`, creates a delivery with the next sequence, and calls `db.saveBall`. PostgreSQL locks the match row, verifies the previous sequence, inserts the ball, updates the aggregate, inserts the outbox record, saves fallback commentary and commits. Only after that commit does the server broadcast locally and publish through Redis. Commentary and innings-summary generation then run asynchronously.

## Failure recovery and scaling

If Redis is unavailable, PostgreSQL remains the source of truth and the outbox retries publication. If a client is slow, the ordered feed closes it rather than allowing unbounded memory. At 100,000 fans, the next scaling steps would be multiple Node instances, Redis fan-out, connection-aware load balancing, backpressure, metrics and capacity testing. The current free deployment is not evidence of 100,000-fan capacity.

## Two-hour learning roadmap

### 0–15 minutes: product and contract

Open the live application and identify the scoreboard, ball feed, predictions, leaderboard, chat, Ask the Match, and connection status. Read the required endpoint list in `README.md` and the organizer contract in `REQUIREMENTS_MATRIX.md`.

### 15–35 minutes: request lifecycle

Read `apps/api/src/server.js` from the route definitions through `simulateBall`. Trace signup, login, prediction submission, chat moderation, Ask, manual simulation, and WebSocket upgrade handling.

### 35–55 minutes: scoring correctness

Read `apps/api/src/engine.js`. Understand legal balls, wides, no-balls, wickets, strike rotation, innings termination, targets, prediction buckets, and settlement. Then review `tests/engine.test.js`.

### 55–75 minutes: persistence and realtime

Read `apps/api/src/db.js`, `apps/api/src/redis.js`, and `apps/api/src/realtime.js`. Explain the PostgreSQL transaction, outbox, Redis pub/sub, simulator lease, replay boundary, and ordered client buffer.

### 75–95 minutes: AI and security

Read `apps/api/src/ai.js` and the AI tests. Be able to explain grounding, strict output validation, timeout, concurrency limit, provider diagnostics, rate-limit cooldown, deterministic fallback, moderation fail-closed behavior, JWT auth, password hashing, rate limiting, and input validation.

### 95–110 minutes: frontend and PWA

Read `apps/web/src/main.jsx`, `apps/web/src/styles.css`, and `apps/web/public/sw.js`. Explain sequence persistence, reconnect behavior, responsive layout, accessibility basics, shell caching, and the known offline-browser limitation.

### 110–120 minutes: evidence and trade-offs

Run `npm test`, `npm run check`, and `npm run lint`. Review `FINAL_AUDIT.md`, `REQUIREMENTS_MATRIX.md`, `AI_USAGE_LOG.md`, and `docs/LOAD_EVIDENCE.md`. Practice stating the OpenRouter quota limitation without calling fallback text AI-generated.

## Important code references

| Topic | File | Key idea |
|---|---|---|
| Scoring | `apps/api/src/engine.js` | Pure deterministic cricket rules |
| HTTP/API | `apps/api/src/server.js` | Routes, auth, simulator and orchestration |
| PostgreSQL | `apps/api/src/db.js` | Transactions, replay storage and outbox |
| Redis | `apps/api/src/redis.js` | Pub/sub, leases and distributed limits |
| Replay | `apps/api/src/realtime.js` | Ordered replay/live merge |
| AI | `apps/api/src/ai.js` | Provider adapter, validation and fallback |
| React UI | `apps/web/src/main.jsx` | Match centre state and interactions |
| PWA | `apps/web/public/sw.js` | Shell caching and offline handling |
| Tests | `tests/*.test.js` | Contract, behavior, engine, provider and integration coverage |

## Honest system summary

The authoritative ball is calculated and persisted before publication. WebSocket clients receive ordered sequence numbers and reconnect with `since` to replay missed balls. PostgreSQL is the durable source of truth; Redis is transport and coordination, not event storage. Ask the Match uses a closed registry of deterministic facts. AI commentary is asynchronous and strictly labeled: provider-generated output has `generated: true`; unavailable or invalid provider output becomes `generated: false` with `provider: deterministic-fallback`. The current free OpenRouter quota has produced HTTP 429 responses, so continuous AI coverage is not claimed.

## Interview practice

The complete 75-question set is in [INTERVIEW_QUESTIONS.md](INTERVIEW_QUESTIONS.md). The original 50 concise questions remain below as a quick revision list.

1. **What is the core product?** A mobile-first live cricket match centre with an authoritative score, ordered realtime feed, predictions, chat, grounded questions, and optional AI commentary.
2. **What is authoritative in the system?** The persisted ball event and scoring engine state, never the browser or an LLM response.
3. **Why is `engine.js` separate?** Pure rules are easier to test, reason about, and reuse without HTTP, database, or network side effects.
4. **How are legal balls counted?** Wides and no-balls do not increment `legalBalls`; overs are derived with integer division and remainder.
5. **How is a score updated?** The engine applies batter runs, extras, wickets, strike changes, boundaries, batter statistics, and bowler statistics in one deterministic transition.
6. **How does the simulator avoid duplicate deliveries?** PostgreSQL locks the match row and checks the expected previous sequence before inserting the next ball.
7. **Why persist before broadcasting?** A subscriber should never receive a ball that cannot be recovered from durable replay.
8. **How does reconnect replay work?** The client sends its last sequence; the server returns all persisted events greater than that value in ascending order.
9. **How is the replay/live race handled?** The server captures a replay boundary and buffers live events above it; the client deduplicates and flushes them in order.
10. **Why use Redis?** Redis provides cross-instance pub/sub, a simulator lease, and distributed chat/login rate limiting.
11. **Is Redis the source of truth?** No. PostgreSQL and its event history are the source of truth; Redis messages can be replayed from storage.
12. **What is the outbox for?** It retains publication work when Redis is unavailable and retries it later without losing the committed event.
13. **How are predictions locked?** A transaction checks the cycle, innings, over, and whether the relevant over has started, then a unique key prevents duplicates.
14. **How are predictions scored?** Exact bucket predictions receive 10 points; adjacent buckets receive 3; other predictions receive 0.
15. **How is auth enforced?** Passwords are hashed with bcrypt, login returns a signed JWT, and protected routes derive the user from the bearer token.
16. **How is admin authorization enforced?** The server checks the authenticated role; a client-provided role cannot grant simulator access.
17. **How is chat rate-limited?** An atomic Redis sliding-window limiter allows at most five messages per ten seconds per authenticated user.
18. **What happens to abusive chat?** It returns HTTP 422 and is neither persisted as visible chat nor broadcast.
19. **What happens when moderation fails?** The configured policy fails closed and returns a temporary rejection rather than silently allowing unchecked content.
20. **How does Ask the Match avoid hallucinations?** It maps supported intents to deterministic match queries and renders answers from verified state; it does not execute arbitrary SQL.
21. **How are prompt injections handled?** Unsupported instructions and arbitrary data requests are rejected before they can change the controlled intent path.
22. **How is AI commentary grounded?** The prompt contains structured delivery facts only, and provider output must pass strict validation before persistence.
23. **Does fallback count as AI?** No. Fallback metadata explicitly says `generated: false` and `provider: deterministic-fallback`.
24. **Why is commentary asynchronous?** The live scoreboard must not wait for a provider call; a delayed commentary update is preferable to a delayed ball.
25. **What happens on provider timeout?** The request is aborted at the configured timeout and the delivery keeps its labeled fallback.
26. **What happens on OpenRouter 429?** Sanitized diagnostics record the rate-limit status and a bounded cooldown prevents hammering the exhausted quota.
27. **Why is M6 not claimed fully compliant?** The existing free provider quota cannot guarantee genuine AI output for every continuously generated delivery.
28. **What does the AI health endpoint expose?** Provider, model, configured state, last sanitized error, status code, and timestamp—never the API key.
29. **How are innings highlights generated?** At innings completion, verified facts are supplied and exactly three valid fact indices are accepted; invalid output falls back visibly.
30. **How is the scorecard protected from browser tampering?** The browser renders server state; scoring, prediction locks, settlement, and authorization happen on the server.
31. **What does the service worker cache?** The application shell and static assets, while API requests remain network-controlled.
32. **What happens during reconnect?** The UI records its last sequence, reconnects with that cursor, replays gaps, and resumes live updates.
33. **What is the known PWA limitation?** The implemented shell cache and reconnect state are present, but the two offline cold-reload assertions are not claimed as fully verified in Chromium.
34. **How is mobile responsiveness implemented?** The React layout uses responsive CSS, touch-sized controls, compact cards, and mobile-first breakpoints.
35. **How are accessibility basics addressed?** Semantic controls, labels, visible focus, status text, and screen-reader-friendly live regions are used where appropriate.
36. **What is the production topology?** Render serves the Node application, Neon provides PostgreSQL, Upstash provides Redis, and the browser uses HTTPS plus secure WebSockets.
37. **What happens if Redis goes down?** PostgreSQL persistence remains authoritative; publication retries through the outbox, while distributed coordination is temporarily degraded.
38. **What happens if PostgreSQL goes down?** New durable operations fail rather than pretending they succeeded; the service must recover storage before claiming normal operation.
39. **What breaks first at 100,000 fans?** A single WebSocket process and outbound fan-out become the bottleneck; horizontal instances, Redis fan-out, backpressure, and connection sharding would be next steps.
40. **Why is the free deployment not an SLA?** Render free services may sleep after inactivity and have limited compute; the application documents that limitation honestly.
41. **How would you test 50 clients?** Open 50 WebSockets, publish a known ball sequence, then assert every client receives every ball within one second with no missing, duplicate, or out-of-order events.
42. **What does the regression suite cover?** API contract, auth, scoring, prediction concurrency, moderation, grounded Ask, WebSocket replay, provider behavior, infrastructure, and restart hydration.
43. **What is the load-test evidence?** The local synthetic run opened 50 clients and observed 5,000 client-ball deliveries with no missing, duplicate, or out-of-order events; it is not hosted-capacity proof.
44. **Why use a local file adapter?** It keeps development and unit tests easy to run without pretending that file storage is production durability.
45. **How are secrets handled?** Secrets are environment variables and are excluded from source, logs, diagnostics, and API responses.
46. **How would you add a new provider safely?** Extend the adapter behind the same interface, preserve timeout/concurrency/validation behavior, add provider tests, and verify account quota before deployment.
47. **Why not increase retries during quota exhaustion?** Retries amplify rate limits and can exhaust free quotas faster; cooldown and visible fallback are safer.
48. **What is the most important trade-off?** The live feed prioritizes correctness and availability, while AI commentary is best-effort and never allowed to block authoritative scoring.
49. **What would you improve next with approval?** Verify a sustainable sponsored or approved AI allocation, then add measured provider integration without changing scoring or replay semantics.
50. **What should you say if asked whether everything is complete?** The core live product and regression suite are working; continuous genuine AI commentary under the current free quota and native push verification remain honestly documented limitations.

## Walkthrough commands

```bash
npm test
npm run check
npm run lint
npm audit --omit=dev --audit-level=high
```

Do not claim a command passed unless its output was actually observed during the walkthrough.
