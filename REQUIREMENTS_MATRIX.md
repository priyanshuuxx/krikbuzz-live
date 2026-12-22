# Krikbuzz Live requirements matrix

Audit date: 2026-12-22. Final source commit: `be440b08273bc2cba5819339f04b48b25bba5216`. Statuses are evidence-bound: VERIFIED means a current local test or objective repository fact supports the claim; IMPLEMENTED BUT UNVERIFIED means code exists without the required external evidence; BLOCKED means an external dependency or organizer clarification is required.

Current local evidence includes 93 regression tests, 7 infrastructure tests, build, lint, dependency audit, browser scenarios and hosted endpoint/load checks. These are separated below into local and production evidence.

| Requirement | Implementation | Evidence | Status | Remaining action |
|---|---|---|---|---|
| M1 Auth, roles, JWT, password hashing, validation | `apps/api/src/server.js`, `store.js` | `tests/api.test.js`, contract tests cover signup/login, duplicate concurrency, missing/expired/tampered JWT, role checks | VERIFIED locally | Rotate deployment secrets and verify hosted auth |
| M2 Correct scoring, extras, wickets, strike, innings | `apps/api/src/engine.js`, `server.js` | `tests/engine.test.js`, `tests/behavior.test.js`, API/infrastructure delivery tests | VERIFIED locally | Expand normalized player/innings schema if the organizer requires it |
| M2 Durable events, transactions, rollback, restart hydration | `apps/api/src/db.js`, `store.js` | `tests/integration/infra.test.js`: PostgreSQL transaction rollback, outbox, restart hydration | VERIFIED locally | Deploy and test managed-service recovery |
| M3 Native WebSocket protocol, replay, ordering, deduplication | `server.js`, `realtime.js`, `main.jsx` | API tests, browser reconnect test, 1/10/50/100-client local load artifacts | VERIFIED locally | Verify through hosted WSS |
| M3 Redis fanout, lease, rate limiting, outage recovery | `redis.js`, `server.js` | Two-instance Redis integration, lease expiry, interruption/outbox recovery | VERIFIED locally | Production Redis monitoring and failover evidence |
| M4 Predictions, lock boundary, settlement, leaderboard, history | `engine.js`, `db.js`, `server.js`, browser UI | Concurrent prediction uniqueness, settlement/API/history/browser tests | VERIFIED locally | Hosted multi-replica verification |
| M5 Authenticated chat, moderation, 429/422 behavior, persistence | `server.js`, `ai.js` | API and browser chat tests, deterministic fail-closed moderation | VERIFIED locally | Live provider moderation and hosted abuse testing |
| M6 Grounded Ask Match intents and refusal | `server.js:answerFor` | API tests cover score, players, target/RRR, boundaries, last over, leaderboard, injection/refusal | VERIFIED locally | Add partnership/most-expensive-over only if rubric requires them |
| M6 Provider-backed commentary and moderation | `ai.js` | Mock/provider adapter tests; bounded concurrency, timeout, safe fallback | IMPLEMENTED BUT UNVERIFIED | Supply authorized Groq/OpenRouter key and verify live calls/costs |
| M6 Exactly three grounded innings highlights | `ai.js`, `server.js`, `main.jsx`, `db.js` | API and infrastructure tests verify three fallback/selected highlights, persistence, UI signal | VERIFIED locally | Live model selection remains unverified |
| M7 Editorial responsive UI, mobile overflow, keyboard flows | `main.jsx`, `styles.css`, `docs/screenshots/` | Installed Chrome rerun: 7 scenarios passed; two cold offline navigation assertions remain blocked by Playwright/Chromium offline emulation | PARTIALLY VERIFIED | Verify cold navigation in a supported real browser/device |
| B1 VAPID push subscriptions and wicket notification path | `server.js`, `db.js`, `sw.js` | Config/validation/browser permission diagnostic; invalid cleanup path tested | IMPLEMENTED BUT UNVERIFIED | Manual supported-browser delivery test with real VAPID keys |
| B2 Offline PWA shell, cursor recovery, stale state | `manifest.webmanifest`, `sw.js`, `main.jsx` | Reconnect and cached-state logic pass; offline reload assertion is blocked by Playwright network emulation | IMPLEMENTED BUT UNVERIFIED | Verify with a real browser/device under hosted HTTPS |
| B3 Voice Ask with editable transcript and fallback | `main.jsx`, browser suite | Browser speech-recognition stub and editable transcript assertion | VERIFIED locally (stubbed) | Manual supported-browser microphone permission test |
| G1/G2 official bonus definitions | Not defined in either supplied directive | Text audit found only the phrase “G1–G2”; no names or acceptance criteria | BLOCKED | Obtain the organizer rubric; do not relabel M3/M6 as official bonuses |
| Public HTTPS/WSS deployment and five-day history | Render + Neon + Upstash | Public `/api/health`, `/api/matches`, `/api/ai/status`, `/api/push/config`, commentary, summaries, chat and leaderboard endpoints responded; public 50-client acceptance remains failed | PARTIALLY VERIFIED | Complete hosted auth/prediction/push tests and obtain retention evidence |
| Public GitHub repository | GitHub publication pending | Authentication works; destination repository did not yet exist at audit start | IMPLEMENTED LOCALLY / PENDING PUBLICATION | Create authorized public repo, push final branch, verify remote hash |
| Secret scan and dependency hygiene | `.gitignore`, `.env.example`, `SECURITY.md` | Manual tracked-file/history scan; `npm audit` reported zero vulnerabilities | VERIFIED locally | Re-run scanner in CI/hosted repository |

## Bonus and deployment boundary

The implementation is locally competition-ready for the core product and infrastructure paths. External LLM calls, native push delivery, HTTPS/WSS, hosting cost/availability, and organizer date-window compliance remain unverified or blocked. The final submission form must remain a manual action.

## Final execution evidence

- GitHub Actions run `50989947736`: passed for commit `be440b0`.
- Regression: 93/93 passed.
- Infrastructure: 7/7 passed.
- Build, lint and dependency audit: passed; audit reported 0 high-severity vulnerabilities.
- Public health and service-worker fix: HTTP 200; deployed `/sw.js` contains the cache-first navigation implementation.
- Public 50-client rerun: failed at client 0028 handshake timeout; partial p50 1,364ms, p95 2,953ms, 154 missing events due to abort. No claim of M3 one-second compliance is made.
- AI: `/api/ai/status` reports configured OpenRouter, model `openrouter/free`, sanitized status HTTP 429/cooldown; commentary and summaries remain `generated:false`.
- Push: `/api/push/config` reports `configured:false`.
