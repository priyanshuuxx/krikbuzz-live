# Krikbuzz Live requirements matrix

Audit date: 2026-12-21. Source of truth: the supplied master engineering directive and the supplied mandatory-completion directive. This matrix audits the repository as it exists now; it does not treat a design proposal, a previous summary, or a local interface stub as production evidence.

## Status key and evidence boundary

- **VERIFIED** — directly supported by a repository test, a reproducible command run during this audit, or an objective repository fact.
- **IMPLEMENTED BUT UNVERIFIED** — implementation is present, but the required behavior lacks sufficient automated, integration, browser, or production evidence.
- **BLOCKED** — verification or completion requires an external credential, account, permission, organizer clarification, or other unavailable dependency.
- **NOT IMPLEMENTED** — the required behavior or integration is absent. A partial stub is called out in the evidence column.

Audit commands run:

- `npm test` — 3 tests passed, 0 failed.
- `node --check apps/api/src/server.js` — passed.
- `node --check apps/api/src/engine.js` — passed.
- `node --check apps/api/src/store.js` — passed.
- `git log --oneline --decorate -10` — two commits are present.

No successful API contract, browser, database, Redis, provider, push, or public-deployment evidence is stored in this repository. A newly present `tests/load/` harness has only a failed preflight artifact against an unavailable port; that is not a performance result. `TESTING.md` and `DEVELOPMENT_PLAN.md` correctly identify most of these gaps. The matrix therefore does not promote source inspection into a verified end-to-end result.

## M1 — Authentication and authorization

| Requirement | Status | Implementation file/function | Test/evidence | Remaining work |
|---|---|---|---|---|
| Exact signup and login contracts | IMPLEMENTED BUT UNVERIFIED | `apps/api/src/server.js`: `POST /api/auth/signup`, `POST /api/auth/login` | Routes and response shapes exist; no server contract test. | Add Supertest/Node integration coverage for success and every required error case. |
| Normalized unique emails and input validation | IMPLEMENTED BUT UNVERIFIED | `server.js`: `validEmail`, signup normalization and duplicate check | Source inspection; no concurrent/endpoint test. | Enforce uniqueness transactionally in PostgreSQL and test case/whitespace collisions. |
| Secure password hashing and no password hash in responses | IMPLEMENTED BUT UNVERIFIED | `server.js`: `bcrypt.hash`, `bcrypt.compare`, `publicUser` from `store.js` | Source inspection; no auth integration test or dependency/security report. | Add auth tests and production secret/configuration checks. |
| JWT signing, verification, expiry, tamper/missing-token handling | IMPLEMENTED BUT UNVERIFIED | `server.js`: `sign`, `auth`; JWT expiry is `7d` | Source inspection; no expired/tampered/missing-token tests. | Add token lifecycle tests and replace the development fallback secret in production configuration. |
| Fan role on public signup; admin bootstrap and server-side admin authorization | IMPLEMENTED BUT UNVERIFIED | `server.js`: signup hardcodes `role: 'fan'`; `bootstrapAdmin`, `admin`, `/simulate` | Route and role checks are present; no authorized/unauthorized integration tests. | Test fan rejection and environment-admin success; document secure bootstrap rotation. |
| Safe login errors and login rate limiting | IMPLEMENTED BUT UNVERIFIED | `server.js`: `loginAttempts`, login handler | Source has a per-process 10-attempt window; no measured test. | Add tests and replace the process-local limiter with a distributed production limiter. |
| Required auth test set: valid/duplicate/invalid signup, valid/invalid login, missing/expired/tampered token, fan/admin simulation | NOT IMPLEMENTED | No auth test file; only `tests/engine.test.js` exists | `npm test` covers engine only. | Add contract and authorization tests without weakening production behavior. |

## M2 — Cricket engine and persistent live feed

| Requirement | Status | Implementation file/function | Test/evidence | Remaining work |
|---|---|---|---|---|
| Authoritative integer legal-ball accounting and over rendering | VERIFIED | `apps/api/src/engine.js`: `applyDelivery`, `oversText`, `initialScore` | `tests/engine.test.js`: 3/3 passed; audit syntax checks passed. | Expand coverage for all edge cases and innings termination. |
| Wides and no-balls add extras without advancing legal balls | VERIFIED | `engine.js`: `applyDelivery`; `nextOutcome` | Engine test covers one wide and one no-ball. | Add byes, leg-byes, multi-run extras, and mixed-event assertions. |
| Wickets, batter runs, boundaries, strike rotation, over transitions, batting/bowling statistics | IMPLEMENTED BUT UNVERIFIED | `engine.js`: `applyDelivery`, `nextOutcome`; `server.js`: `simulateBall` | Wicket/boundary fields and strike rotation exist; tests do not cover wickets or bowling statistics. | Add rule-level tests and complete batter/bowler aggregates. |
| Persistent immutable ball event with match/cycle/seq/innings/over/delivery/player/runs/extras/wicket/legal/snapshot/time/commentary status | IMPLEMENTED BUT UNVERIFIED | `server.js`: `simulateBall`; `store.js`: `persist` | Event object contains most fields and is appended before `broadcast`; only JSON persistence is used and no restart test exists. | Move the model to PostgreSQL with foreign keys, indexes, immutable rows, and a restart/recovery test. |
| Always-live `demo` simulator, approximately one delivery every 2.5–3 seconds, no connected-client dependency | IMPLEMENTED BUT UNVERIFIED | `server.js`: `setInterval(() => simulateBall(), 2800)`, `simulateBall` | Source implements a 2.8s timer; no long-running timing evidence is recorded. | Measure cadence, graceful shutdown, restart recovery, and behavior under multiple processes. |
| Seeded outcomes and demo match loop with sequence numbers retained across cycles | IMPLEMENTED BUT UNVERIFIED | `server.js`: `nextOutcome` seed calculation, cycle reset in `simulateBall` | Source increments `seq` and resets score while retaining sequence; no loop/restart test. | Prove monotonic sequences across process restarts and completed cycles with durable storage. |
| Persist before broadcasting | IMPLEMENTED BUT UNVERIFIED | `server.js`: `simulateBall` calls `persist()` before `broadcast()` | Ordering is visible in source; no fault-injection test for a failed persistence or publication. | Use a database transaction plus transactional outbox and test crash windows. |
| PostgreSQL persistence for users, matches, cycles, innings, players, balls, predictions, settlements, chat, commentary, summaries, subscriptions, outbox | IMPLEMENTED BUT UNVERIFIED | `apps/api/src/db.js`: `PostgresPersistence`, schema, `saveBall`, `savePrediction`, `saveChat`, `saveCommentary`, `saveSubscription`; `server.js` initializes/hydrates it when `DATABASE_URL` exists | `pg` dependency, schema, transaction and outbox code are present in uncommitted work; no PostgreSQL service, migration, or restart test is present. The schema still models some concepts as JSON/columns rather than all requested normalized tables, while JSON remains the local mirror. | Run against real PostgreSQL, add migrations/normalization for cycles/innings/players/settlements, make database transactions authoritative, and record restart evidence. |
| Simulated data visibly labeled and not presented as real cricket | VERIFIED | `server.js`: `simulated: true`; `main.jsx`: “Simulated live match” and “DEMO MATCH” | Labels are present in API state and the primary UI. | Preserve labeling in any production deployment and recruiter screenshots. |

## M3 — Distributed realtime WebSocket system

| Requirement | Status | Implementation file/function | Test/evidence | Remaining work |
|---|---|---|---|---|
| Native `/ws?matchId=<id>&since=<seq>` protocol and required `type: "ball"`, integer `seq` | IMPLEMENTED BUT UNVERIFIED | `server.js`: HTTP upgrade, `wss.on('connection')`, `broadcast`, `simulateBall` | Native `ws` server and message shape exist; no standard-client contract test is committed. | Add WebSocket contract/integration tests. |
| Match-specific public subscriptions, ordered historical replay, and increasing sequences | IMPLEMENTED BUT UNVERIFIED | `server.js`: connection handler captures `boundary`, filters/sorts balls; `main.jsx`: cursor replay | Implementation is present; no reconnect/replay evidence or raw event log is stored. | Test replay from old cursors, empty replay, active simulation, and multi-cycle history. |
| Replay/live race buffering and deduplication | IMPLEMENTED BUT UNVERIFIED | `server.js`: `client.replaying`, `client.queued`, replay boundary; `main.jsx`: `lastSeq` deduplication | A basic queue/boundary design exists; no race, duplicate, or gap-injection test. | Prove the algorithm under concurrent delivery, Redis duplicates, process restart, and replay failure. |
| Heartbeats, stale cleanup, slow-client backpressure | IMPLEMENTED BUT UNVERIFIED | `server.js`: `setInterval` ping/pong and `bufferedAmount` close | Source includes both controls; no timeout/backpressure test. | Add automated stale/slow client tests and bounded per-client buffering. |
| Client connection state, reconnect behavior, sequence cursor and gap recovery | IMPLEMENTED BUT UNVERIFIED | `main.jsx`: `connected`, `onclose`, `lastSeq`, `load` | UI exposes Live/Reconnecting and stores a cursor; browser automation is absent. | Add Playwright/browser tests and an explicit gap indicator/recovery verification. |
| Redis Pub/Sub cross-instance broadcast, duplicate handling, interruption recovery, single simulator coordination | IMPLEMENTED BUT UNVERIFIED | `apps/api/src/redis.js`: `RedisInfrastructure.init`, `publish`, `acquireSimulatorLease`, `rateLimit`; `server.js` wires publish/subscribe and deduplication | `redis` dependency and cross-instance hooks are present in uncommitted work; no Redis service, two-process run, interruption test, or measured cross-instance delivery evidence. | Run two real instances against Redis/PostgreSQL, test duplicate and outage recovery, harden lease renewal/failover, and record results. |
| Transactional outbox or equivalent durable publication recovery | NOT IMPLEMENTED | No outbox module/table; `broadcast` is in-process | Source only broadcasts after JSON write. | Implement durable outbox processing and replay from PostgreSQL after publication failure. |
| Required 1/10/50/100-client load measurements and reconnect tests | IMPLEMENTED BUT UNVERIFIED | `tests/load/harness.js` and `tests/load/README.md` implement native-client measurement and raw/summary output | A failed 2-client preflight artifact exists for `http://127.0.0.1:39999`; no successful 1/10/50/100-client run or reconnect result exists. | Run the harness against a live API at 1, 10 and 50 clients (100 if feasible), then record all required metrics and reconnect/replay cases. |

## M4 — Predictions and leaderboard

| Requirement | Status | Implementation file/function | Test/evidence | Remaining work |
|---|---|---|---|---|
| Allowed buckets and exact/adjacent/non-adjacent scoring | VERIFIED | `engine.js`: `BUCKETS`, `bucketFor`, `pointsFor` | `tests/engine.test.js` passes bucket boundaries and 10/3/0 scoring. | Add endpoint-level and settlement tests. |
| Prediction endpoint, upcoming-over selection, one prediction per user/cycle/innings/over | IMPLEMENTED BUT UNVERIFIED | `server.js`: `POST /api/matches/:id/predictions`; in-process `m.predictions.some` check | Route and UI submission exist; no API or concurrency test. | Add database uniqueness and endpoint tests, including repeated demo cycles. |
| Server-side lock at the first delivery, including an illegal delivery | IMPLEMENTED BUT UNVERIFIED | `server.js`: `locked` checks `m.balls.some(...)` for the target over | The check is present and includes any first ball; no boundary/illegal-delivery test. | Use a transactional lock shared with ball creation and test simultaneous requests. |
| Automatic, idempotent settlement and deterministic leaderboard ordering | IMPLEMENTED BUT UNVERIFIED | `server.js`: `simulateBall` over settlement; leaderboard route sorts points/name | Settlement uses a `settled` flag in memory/JSON; no idempotency or crash test. | Add a settlement table/unique key, transaction tests, and restart verification. |
| Live leaderboard updates to connected UI | NOT IMPLEMENTED | Server broadcasts `type: 'leaderboard'`; `main.jsx` handles only `ball` and `chat` messages | Broadcast signal exists, but the browser does not consume it; leaderboard is loaded once. | Handle leaderboard events, refresh after settlement, and test realtime updates. |
| Prediction history and accuracy statistics | NOT IMPLEMENTED | `m.predictions` stores basic rows; no history/accuracy route or UI | No implementation or test evidence. | Add history, accuracy aggregation, and match-cycle semantics. |
| Concurrent duplicate submissions and locking-boundary tests | NOT IMPLEMENTED | No integration/concurrency tests | Only pure engine tests exist. | Add concurrent request tests against the production database adapter. |

## M5 — Realtime fan chat

| Requirement | Status | Implementation file/function | Test/evidence | Remaining work |
|---|---|---|---|---|
| Authenticated match-specific submission, history, names, timestamps, realtime broadcast | IMPLEMENTED BUT UNVERIFIED | `server.js`: GET/POST chat routes, `broadcast`; `main.jsx`: chat panel and form | Source contains the flow; no API/WebSocket integration test. | Add contract, persistence, broadcast, and reconnect-history tests. |
| Length validation, plain-text rendering/XSS resistance, accessible chat controls | IMPLEMENTED BUT UNVERIFIED | `server.js`: 280-character validation; `main.jsx`: text nodes and `aria-label`s | Static source supports the behavior; no browser accessibility/XSS test. | Add malicious-text and keyboard/browser tests. |
| Five messages per ten seconds and sixth-message HTTP 429 | IMPLEMENTED BUT UNVERIFIED | `server.js`: `chatAttempts` per-process sliding timestamps | Source implements the threshold; no measured endpoint test. | Replace with atomic Redis sliding-window limiting and test concurrent requests across instances. |
| Abusive message HTTP 422 before persistence/broadcast | IMPLEMENTED BUT UNVERIFIED | `server.js`: `abuse` regex before message creation | Previous project report mentions a smoke test, but no raw artifact is in the repo; current test suite does not cover it. | Add normal/abusive/Hindi/Hinglish/bypass test cases and verify no stored/broadcast message. |
| Actual AI moderation, prompt-injection handling, provider failure safe policy | IMPLEMENTED BUT UNVERIFIED | `apps/api/src/ai.js`: `moderateChat`; `server.js`: chat route calls it before persistence; provider failure safe-block path exists | Groq/OpenRouter-compatible provider code, deterministic supplement, timeout and safe fallback are present in uncommitted work; no provider credential or moderation test evidence. | Run English/Hindi/Hinglish, bypass, injection, provider-timeout, 422/no-persist/no-broadcast tests against an authorized provider. |

## M6 — AI engineering

| Requirement | Status | Implementation file/function | Test/evidence | Remaining work |
|---|---|---|---|---|
| Controlled Ask the Match fallback with bounded supported intents and source sequence | IMPLEMENTED BUT UNVERIFIED | `server.js`: `answerFor`, `/ask`; `main.jsx`: Ask panel | Deterministic regex response and `sourceSeq` exist; no factual-answer test suite. | Replace guessed values with deterministic score/stat queries and test supported/unsupported/injection questions. |
| Verified numerical facts: top scorer, top bowler, partnerships, previous overs, required run rate, boundaries, leaderboard | NOT IMPLEMENTED | `answerFor` uses simplified/fabricated values such as `match.players[0]` and `runs - 5`; no controlled tool registry | Source inspection shows only partial intents and no player/bowler aggregates. | Add normalized statistics and controlled tools with validated arguments and deterministic rendering. |
| External LLM provider integration with structured output, timeout, retries, bounded concurrency, cost/token visibility and circuit breaker | IMPLEMENTED BUT UNVERIFIED | `apps/api/src/ai.js`: provider selection, `AbortSignal.timeout`, Groq/OpenRouter-compatible chat calls, deterministic fallback | Provider adapter and `.env.example` configuration exist; no API key, quota/cost logger, retry/backoff, concurrency limiter, or circuit breaker is present, and no provider call is verified. Credential verification is BLOCKED without an authorized key. | Add bounded retries/concurrency/circuit breaker/cost logging, configure an authorized provider, and run timeout, quota, and factual-output tests. |
| Distinct asynchronous AI commentary for every delivery, persisted and separately broadcast | IMPLEMENTED BUT UNVERIFIED | `server.js`: `simulateBall` persists/broadcasts fallback immediately, then asynchronously calls `generateCommentary` and saves/broadcasts generated text; `ai.js`: `generateCommentary` | The async path and fallback distinction exist in uncommitted work; no provider-backed delivery, queue durability, structured validation, retry, or every-ball evidence. | Add durable job state/retry/concurrency controls, validate output, test provider failure, and verify distinct commentary for every delivery. |
| Exactly three grounded AI innings highlights persisted and displayed at innings end | NOT IMPLEMENTED | `match.summaries` exists as a field but no generation/display path exists | No function, route, UI, or test generates summaries. | Implement grounded summary jobs and UI with exactly-three validation. |
| AI workload estimate through 2027-01-31 and quota/pricing controls for approximately 28,800 deliveries/day | NOT IMPLEMENTED | `ai.js` has a model/timeout setting but no workload or cost model | No usage estimate, quota, budget, token logging, or pricing evidence. | Select a provider, calculate workload/cost, set budgets/alerts, and document assumptions. Provider verification is BLOCKED until an authorized provider is available. |

## M7 — Premium product design and UX

| Requirement | Status | Implementation file/function | Test/evidence | Remaining work |
|---|---|---|---|---|
| Original live-first visual identity, simulated labeling, score prominence and no unnecessary onboarding | IMPLEMENTED BUT UNVERIFIED | `apps/web/src/main.jsx`; `apps/web/src/styles.css` | Direct live-match route, custom wordmark text, dark sports palette, and visible demo label exist; no screenshot review artifact. | Capture and review actual 320/375/390/768/1024/1440px screenshots and fix findings. |
| Desktop match centre: scoreboard, scorecard, recent balls, feed, predictions, leaderboard, chat and assistant | IMPLEMENTED BUT UNVERIFIED | `main.jsx`: sections in `App`; CSS grid layout | Components are present in source; no browser/e2e evidence. | Verify all controls and data updates in a real browser; add missing detailed bowling/partnership views if required by rubric. |
| Mobile-first layout from 320px, usable touch controls, bottom navigation/tabs, no overflow | IMPLEMENTED BUT UNVERIFIED | `styles.css`: 850px/480px media rules; `main.jsx` responsive sections | Responsive rules exist; no viewport screenshots or automated layout test; no bottom navigation is implemented. | Run viewport review, add accessible mobile navigation/tabs, and correct overflow/focus issues. |
| Live interactions: score updates, wicket/boundary chips, connection state, timestamps, feedback, loading/error/empty states | IMPLEMENTED BUT UNVERIFIED | `main.jsx`: WebSocket state, chips, toast, empty state; `styles.css` states | Some interactions are implemented; no browser evidence and no offline indicator/new-message indicator. | Add explicit offline/last-sync state, skeletons, error recovery, and browser interaction tests. |
| Semantic HTML, keyboard navigation, focus indicators, labels, ARIA live updates, contrast and reduced motion | IMPLEMENTED BUT UNVERIFIED | `main.jsx` labels/sections/forms; `styles.css` reduced-motion rule | Static labels and reduced-motion CSS exist; no accessibility audit or keyboard test. | Run axe/keyboard/manual audit, add visible focus styles and non-disruptive live-region strategy. |

## Good-to-have requirements (G1–G2)

The supplied master directive names “G1–G2” in its objectives but does not define either requirement, scoring rule, or acceptance criterion. Treating an invented feature as the official G1/G2 would be misleading.

| Requirement | Status | Implementation file/function | Test/evidence | Remaining work |
|---|---|---|---|---|
| G1 — official good-to-have definition | BLOCKED | No G1 definition appears in either supplied directive | Text audit found only the reference to “G1–G2”. | Obtain the organizer’s rubric or paste the missing G1 definition before scoring it. |
| G2 — official good-to-have definition | BLOCKED | No G2 definition appears in either supplied directive | Text audit found only the reference to “G1–G2”. | Obtain the organizer’s rubric or paste the missing G2 definition before scoring it. |
| Optional recruiter-impressive additions: wagon wheel, over/run-rate chart, momentum, shareable scorecard, accuracy history, observability page | NOT IMPLEMENTED | No corresponding component or route; only the current score-rate field exists | Master lists these as recommendations, not named G1/G2 requirements. | Consider only after mandatory, infrastructure, AI, and bonus verification. |

## Official bonuses

| Bonus | Status | Implementation file/function | Test/evidence | Remaining work |
|---|---|---|---|---|
| B1 — real wicket Web Push using VAPID, persisted subscriptions, permission/removal, invalid cleanup and wicket delivery | IMPLEMENTED BUT UNVERIFIED | `server.js`: VAPID setup, `/api/push/config`, POST/DELETE subscription routes, `notifyWicket`; `db.js`: `push_subscriptions`; `sw.js`: push handler | `web-push` dependency and backend delivery/cleanup code are present in uncommitted work; no frontend permission/subscription UI, VAPID values, or actual browser delivery evidence. | Add explicit preference/permission UI, configure authorized VAPID keys, test real supported-browser delivery and expired-subscription cleanup. |
| B2 — installable offline PWA with shell, last-known scorecard, stale/last-sync marker and catch-up | IMPLEMENTED BUT UNVERIFIED | `manifest.webmanifest`, `sw.js`, `main.jsx` local sequence cursor and reconnect | Manifest/service worker/cache code exists; manifest has `icons: []`, API data is explicitly excluded from cache, and no scorecard snapshot/offline indicator exists. | Add icons, cache only safe last-known scorecard data, show stale/last-sync status, test network loss and reconnect catch-up in a browser. |
| B3 — Voice Ask the Match with permission handling, editable transcript, grounded submission and graceful unsupported-browser path | IMPLEMENTED BUT UNVERIFIED | `apps/web/src/main.jsx`: `askByVoice` uses `SpeechRecognition`/`webkitSpeechRecognition`, sets editable `ask` state, and handles unsupported/error cases; Voice button is in the Ask form | Feature-detection and microphone error handling are present; no supported-browser interaction, permission-denial, transcript-edit, or grounded-answer test exists. | Verify in a supported browser, test denied/unsupported cases, add explicit transcript UX evidence, and confirm the submitted answer uses grounded statistics. |

## Production deployment and infrastructure

| Requirement | Status | Implementation file/function | Test/evidence | Remaining work |
|---|---|---|---|---|
| Reproducible container/local deployment configuration | IMPLEMENTED BUT UNVERIFIED | `Dockerfile`, `docker-compose.yml` | Files define a Node container and a persistent JSON volume; no Docker build/run evidence is stored. | Build and run the image, test health/WebSocket through the container, and document measured results. |
| Long-running backend, automatic restart, HTTPS/WSS, persistent PostgreSQL and Redis, health checks | NOT IMPLEMENTED | `docker-compose.yml` contains one `krikbuzz` service only; `server.js` listens on HTTP | No PostgreSQL, Redis, reverse proxy, TLS, restart policy, or production healthcheck configuration. | Provision authorized hosting and managed services; add secure environment variables, restart/health policies, and production verification. |
| Public deployment URL and fresh unauthenticated verification of every API/WebSocket contract | BLOCKED | No deployment URL in repository; `DEVELOPMENT_PLAN.md` records missing hosting credentials | No public endpoint or production smoke report. | Obtain hosting/account authorization, deploy, test from a fresh browser, and record URL/evidence. Do not call localhost a deployment. |
| Availability through 2027-01-31, quotas, inactivity policy and cost review | BLOCKED | No hosting provider configuration or funding | No provider, plan, quota, or cost evidence. | Select a provider with explicit approval, verify limits/costs, and document the retention/availability basis. |
| Production PostgreSQL restart recovery and continuous simulator | NOT IMPLEMENTED | JSON store and process timer only | No database adapter or restart test. | Implement and run restart/failover tests before claiming persistence. |

## Git and repository requirements

| Requirement | Status | Implementation file/function | Test/evidence | Remaining work |
|---|---|---|---|---|
| Meaningful existing Git history | VERIFIED | Git history: `6c75e6b chore: initialize Krikbuzz Live workspace and docs`; `7d8bc2f feat: build live match centre with realtime fan features` | `git log` during audit shows two non-empty commits; no artificial commit is added by this task. | Preserve history and add only truthful commits if later implementation work occurs. |
| Public repository created in the permitted date window | BLOCKED | No remote/public repository URL or creation metadata in workspace | `DEVELOPMENT_PLAN.md` says GitHub CLI authentication is invalid. | Authenticate or obtain repository access, create/verify the public repository date, and record the URL. |
| Five-day commit-history requirement | NOT IMPLEMENTED | Only two commits are present on the current branch; no evidence of five days | Git history cannot substantiate five days of development. | Do not backdate or fabricate commits; document the accelerated timeline and use remaining time for genuine review/testing. |
| Complete history secret scan before publication | IMPLEMENTED BUT UNVERIFIED | `.gitignore`, `.env.example`, `SECURITY.md` | No committed scan output or tool result; source contains a development fallback JWT secret string, though no real credential is evidenced. | Run a complete history scanner, inspect findings, rotate any exposed real credentials, and record the result. |
| Clean final working tree | IMPLEMENTED BUT UNVERIFIED | Repository status was clean before this matrix was added | Audit intentionally changes only this file; no final status after the addition is claimed here. | Verify `git status` after review and before submission. |

## Documentation and recruiter evidence

| Requirement | Status | Implementation file/function | Test/evidence | Remaining work |
|---|---|---|---|---|
| README: overview, local setup, API list, current limitations, AI disclosure | IMPLEMENTED BUT UNVERIFIED | `README.md` | File exists and is honest about absent deployment, but its statement that PostgreSQL/Redis/provider work is absent is now stale relative to uncommitted adapter files. | Reconcile README with the current partial adapters; add screenshots, migration instructions, and a verified feature matrix. |
| ARCHITECTURE: current flow, replay, prediction lock, AI grounding and production evolution | IMPLEMENTED BUT UNVERIFIED | `ARCHITECTURE.md` Mermaid diagram and sections | Current architecture is documented, but it still describes PostgreSQL/Redis/provider work as future and lacks required ER/failure diagrams. | Update diagrams to distinguish the newly added adapters from verified production behavior; add schema and failure sequences. |
| AI_USAGE_LOG accurate disclosure | IMPLEMENTED BUT UNVERIFIED | `AI_USAGE_LOG.md`; current provider adapter is `apps/api/src/ai.js` | The log accurately records prior no-provider behavior but is stale now that a Groq/OpenRouter-compatible adapter exists; no provider call is verified. | Record the adapter, configured provider, human review, failure tests, and limitations without claiming a live provider. |
| TESTING with commands, actual results, contract/load/reconnect/browser evidence and failures | IMPLEMENTED BUT UNVERIFIED | `TESTING.md`; `tests/load/harness.js` and failed raw/summary artifacts | It records the 3-engine-test scope and missing evidence; the new harness has only a failed preflight run and the document has not been updated for it. | Add reproducible API, WebSocket, load, browser, database, provider, push, and security results as they are actually run. |
| SECURITY threat model, findings, mitigations and remaining limitations | IMPLEMENTED BUT UNVERIFIED | `SECURITY.md` | Covers current auth, XSS, rate-limit and known production gaps; no dependency scan, history scan, origin validation, or penetration evidence. | Run practical security checks and document findings, severity, remediation, and residual risk. |
| INTERVIEW_GUIDE: actual source references, at least 40 project-specific Q&A, exercises and no invented feature claims | IMPLEMENTED BUT UNVERIFIED | `INTERVIEW_GUIDE.md` | Contains 40 numbered Q&A and honest limitations; no practical exercises and several answers describe future production work. | Add code-reading exercises and update answers after any implementation changes; label future design separately from current behavior. |
| DEVELOPMENT_PLAN: completed/pending milestones, blockers, verification state | IMPLEMENTED BUT UNVERIFIED | `DEVELOPMENT_PLAN.md` | It lists PostgreSQL/Redis/provider/push/load/deployment as pending, but does not reflect the newly added partial adapters/harness. | Reconcile pending items with the current uncommitted implementation and this matrix. |
| Recruiter evidence package: screenshots, ER/reconnect/prediction/grounding diagrams, raw load results, security report, production report and 60–90s walkthrough | NOT IMPLEMENTED | No screenshot/evidence directory, load raw results, production report, or walkthrough script | Repository file inventory contains none of these artifacts. | Produce evidence from the actual application only after the corresponding features are verified. |
| CI/CD workflow for install, lint, typecheck, tests, integration/contract tests, build and security checks | NOT IMPLEMENTED | No `.github/workflows/` file; `package.json` has only local scripts | File inventory shows no workflow and no TypeScript/typecheck/integration scripts. | Add CI after tests and infrastructure adapters exist; do not claim CI currently runs. |

## Quality-gate summary

| Gate | Status | Basis |
|---|---|---|
| A — build quality | IMPLEMENTED BUT UNVERIFIED | Engine/API syntax and 3 unit tests passed in this audit; production build, typecheck and lint are not independently evidenced here, and new adapter syntax still needs checking. |
| B — mandatory functionality | NOT IMPLEMENTED | Core MVP paths and partial PostgreSQL/Redis/provider adapters exist, but production persistence, distributed correctness, full prediction/chat concurrency, and several required statistics/features are not verified or complete. |
| C — realtime correctness | NOT IMPLEMENTED | A load harness and partial Redis/outbox hooks exist, but there are no successful 50-client measurements, cross-instance test, or documented replay test. |
| D — product quality | IMPLEMENTED BUT UNVERIFIED | Responsive UI source exists; no required screenshot, accessibility, or browser interaction evidence. |
| E — bonuses | IMPLEMENTED BUT UNVERIFIED | Backend VAPID/subscription/delivery hooks, voice controls, and partial offline shell exist; real browser push/offline scorecard/voice behavior is not verified. |
| F — security | IMPLEMENTED BUT UNVERIFIED | Basic controls exist and limitations are documented; required audit/scans/provider guardrails are not evidenced. |
| G — deployment | BLOCKED | No authorized hosting/account/production URL. |
| H — repository | IMPLEMENTED BUT UNVERIFIED | Two commits and required baseline documents exist; public-repo date, five-day history, history scan, and final clean-state verification remain open. |

## Bottom line

## 2026-12-21 implementation addendum

The following evidence was added after the initial audit:

| Area | Status | Evidence |
|---|---|---|
| PostgreSQL persistence | VERIFIED locally | PostgreSQL 16 container; schema initialization, transactional ball/outbox writes, and restart hydration from 103 to 110 persisted balls. |
| Redis infrastructure | VERIFIED locally | Redis 7 container; two backend instances on ports 3011/3012 received identical ordered `[1736,1737,1738,1739,1740]`; simulator lease prevented duplicate writers. |
| WebSocket load | VERIFIED locally | 1/10/50/100-client harness runs; 50-client/100-ball run: 5,000 deliveries, zero missing/duplicate/out-of-order, p50 3ms, p95 6ms, p99 9ms, max 21ms. |
| Replay | VERIFIED locally | Disconnect/reconnect recovered `[1433,1434,1435,1436]` in order while simulation continued. |
| Redis interruption | VERIFIED locally | Sequence paused safely at 1828 during stop and recovered to 1862 after restart. |
| External LLM | IMPLEMENTED BUT UNVERIFIED | `apps/api/src/ai.js` supports Groq/OpenRouter-compatible calls, timeout, grounded prompts, and safe fallback; no authorized key was available. |
| VAPID push | IMPLEMENTED BUT UNVERIFIED | Subscription storage, service-worker push handler, VAPID delivery, invalid-subscription cleanup, and UI permission flow exist; no supported-browser delivery was verified. |
| Offline/voice | IMPLEMENTED BUT UNVERIFIED | Cached scorecard fallback, offline indicator, speech-recognition feature detection, editable transcript, and graceful errors exist; browser interaction evidence remains open. |

The remaining gaps are public hosting/HTTPS, external provider credentials, actual browser push delivery, comprehensive browser accessibility evidence, full normalized domain coverage for players/innings/cycles, and five-day/public-repository organizer compliance. No unverified feature is promoted to VERIFIED by source inspection alone.
