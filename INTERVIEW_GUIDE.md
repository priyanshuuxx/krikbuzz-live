# Interview guide

1. **What is Krikbuzz?** A live, replayable cricket centre with a deterministic always-live demo match.
2. **Why native WebSockets?** They satisfy standard browser compatibility without locking the protocol to Socket.IO.
3. **How are balls ordered?** Every persisted event receives a monotonically increasing integer `seq`.
4. **How does reconnect work?** The browser reconnects with its last cursor; the server replays persisted events in ascending order and the browser deduplicates old cursors.
5. **What is authoritative?** `apps/api/src/engine.js` and the persisted match state, never the client.
6. **How are overs stored?** As integer legal balls; `4.5` is rendered from 29 legal balls, never treated as a float.
7. **Do wides count?** No; the engine adds the extra run but does not increment legal balls.
8. **Do no-balls count?** No, with the same distinction.
9. **How are predictions scored?** Exact bucket 10, adjacent 3, otherwise 0 through `pointsFor`.
10. **How do you prevent duplicate predictions?** The adapter checks user/cycle/innings/over uniqueness; production should add a SQL unique index.
11. **How does chat avoid XSS?** React renders plain text, never unsanitized HTML.
12. **How does chat moderation work?** A safety filter rejects abusive text before it is persisted or broadcast.
13. **What is the current AI implementation?** A deterministic grounded assistant with explicit fallback commentary labels.
14. **Why no generic chatbot?** Match facts must come from verified state, not model guesses.
15. **What happens if an LLM times out?** The simulator remains independent; deterministic fallback commentary continues.
16. **Why persist before broadcast?** Replay can recover an event only when it is already durable.
17. **What is the local durable store?** A JSON adapter used to keep the workspace runnable without external services.
18. **What changes for production?** PostgreSQL transactions, outbox events, Redis Pub/Sub and atomic rate limits.
19. **How is admin protected?** JWT claims are verified server-side and the simulation route requires `role === admin`.
20. **Can public signup create admins?** No, signup hardcodes the fan role.
21. **Why is the scoreboard public?** The brief requires public subscriptions without authentication.
22. **How does the simulator run?** A process timer emits a deterministic event every 2.8 seconds and loops innings.
23. **What does the client cache offline?** The application shell and the last sequence cursor; private API responses are not cached by the service worker.
24. **What would you measure next?** p50/p95/p99 and max WebSocket delivery latency, missing/duplicate/out-of-order counts, and reconnect time.
25. **What breaks first at 100,000 fans?** Gateway file descriptors, network egress, and reconnect storms are likely before scoring CPU.
26. **Why use a sequence cursor?** It is compact, durable, and easy to compare for gaps and duplicates.
27. **How are wicket and boundary states shown?** Ball labels and visual chips derive from persisted event fields.
28. **How does the assistant refuse?** Unsupported questions return a bounded capability response rather than inventing historical facts.
29. **Why separate commentary from ball events?** Score delivery stays fast; commentary can be asynchronous or unavailable.
30. **How is score rate calculated?** Runs divided by legal balls/6, with zero-safe handling.
31. **How are innings transitions represented?** The match `innings` and `cycle` change while `seq` never resets.
32. **Why keep `seq` across loops?** Reconnect cursors remain globally meaningful.
33. **How is slow-client backpressure handled?** Connections with excessive `bufferedAmount` are closed with a retryable status.
34. **What is not yet proven?** Public deployment, Redis cross-instance delivery, 50-client measurements, and real push delivery.
35. **How do you document that?** `TESTING.md` and `DEVELOPMENT_PLAN.md` distinguish implemented from unverified behavior.
36. **Why local storage?** It makes the simulator and contract runnable with no external account or cost.
37. **What is the push limitation?** The service worker supports push handling, but subscription delivery requires configured VAPID keys.
38. **How is accessibility approached?** Semantic sections, labels, focusable controls, strong contrast, and reduced-motion CSS support.
39. **What is the main UX decision?** Keep score, connection state, and recent balls above the fold while feed and fan tools sit below.
40. **What was AI-assisted?** Architecture, implementation scaffolding, styling, documentation and test design; the disclosure is in `AI_USAGE_LOG.md`.

## Practical code-reading exercises

1. Run `npm test`, then change `pointsFor` in `apps/api/src/engine.js` and add a regression test before restoring the contract.
2. Start `docker compose up -d postgres redis`, run two API processes with `DATABASE_URL` and `REDIS_URL`, and explain the lease in `apps/api/src/redis.js`.
3. Run `SIM_INTERVAL_MS=40 CLIENTS=50 BALLS=100 node tests/load/harness.js` and interpret the raw/summary artifacts without changing the measurements.
4. Disconnect a WebSocket, wait for deliveries, reconnect with the last `seq`, and inspect the replay boundary in `apps/api/src/server.js`.
5. Set `LLM_PROVIDER=groq` and `LLM_API_KEY` in a private environment, then test provider success and timeout fallback in `apps/api/src/ai.js`; never commit the key.
6. Set VAPID values using `npm run generate:vapid` output in a secret manager, click “Enable wicket alerts,” and verify browser permission/delivery on a supported browser.
7. Disable network access in a browser after the scorecard loads and explain why `krikbuzz-last-score` is safe to reuse while private API responses are not cached.
