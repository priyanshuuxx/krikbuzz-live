# Krikbuzz Live — 75 walkthrough questions and answers

Answers refer to the actual repository. Start concise, then expand with the cited file when asked.

## 15 basic project questions

1. **What did you build?** A realtime cricket centre with live scoring, WebSocket replay, predictions, chat, grounded Ask, AI commentary and a React PWA.
2. **What is the demo match ID?** `demo`; the simulator continuously advances that match.
3. **What is authoritative?** The persisted server ball event and scoring state, never the browser or an LLM response.
4. **What stack did you use?** React/Vite, Node/Express, native `ws`, PostgreSQL, Redis, bcrypt, JWT and web-push.
5. **Where is scoring?** `apps/api/src/engine.js`, kept pure and transport-independent.
6. **Where are routes and sockets?** `apps/api/src/server.js`.
7. **Where is the UI?** `apps/web/src/main.jsx` and `styles.css`.
8. **What is persisted?** Users, matches, balls, predictions, chat, commentary, summaries, subscriptions and outbox events.
9. **How does a fan connect?** REST loads a snapshot and recent balls, then WebSocket connects with the last sequence.
10. **What happens locally without services?** The atomic file adapter supports development; production requires PostgreSQL and Redis.
11. **What is publicly working?** The live root, health endpoint, match API and WebSocket feed.
12. **What is the release verdict?** Ready with disclosed limitations, not total rubric compliance.
13. **What is the live URL?** `https://krikbuzz-live-p3kg.onrender.com`.
14. **What is the repository URL?** `https://github.com/priyanshuuxx/krikbuzz-live`.
15. **What would you demo first?** The changing score, replay, prediction lock, grounded Ask and visible AI/fallback label.

## 20 implementation questions

16. **How are legal balls counted?** `applyDelivery` increments `legalBalls` only when `outcome.legal` is true.
17. **How are wides/no-balls handled?** They add extras and runs but do not consume a legal ball.
18. **How does strike rotate?** Odd completed runs rotate batters; the end of a legal over swaps them again.
19. **How does an innings end?** `inningsEnded` checks legal balls, wickets or a chase reaching its target.
20. **How is a target created?** `nextInnings` sets first-innings runs plus one and resets the score.
21. **How is sequence generated?** The next sequence equals the stored sequence plus one.
22. **How are duplicate deliveries prevented?** `saveBall` locks the match and verifies the previous sequence.
23. **Why lock the match row?** It serializes concurrent delivery and prediction transitions.
24. **How are predictions locked?** A transaction checks the over has not started and a unique key rejects duplicates.
25. **How are prediction points calculated?** Exact is 10, adjacent is 3, otherwise 0.
26. **How is chat rate-limited?** Redis runs an atomic Lua sliding-window operation; local memory is only a fallback.
27. **What happens to abusive chat?** HTTP 422 is returned before visible persistence or broadcast.
28. **How does Ask work?** `answerFor` maps controlled phrases to verified score facts.
29. **Why no arbitrary SQL?** User text selects only registered intent patterns; it never becomes SQL.
30. **How does voice Ask work?** SpeechRecognition puts a transcript into the normal Ask input; text remains the fallback.
31. **How are push subscriptions stored?** Validated endpoint/keys are stored in `push_subscriptions` with endpoint uniqueness.
32. **How are expired subscriptions removed?** 404/410 push responses remove the endpoint from state and persistence.
33. **How are summaries persisted?** The table is unique per match/cycle/innings, preventing duplicates.
34. **Why are summaries asynchronous?** They start after the delivery has committed and broadcast.
35. **How are React balls merged?** Old sequences are ignored, gaps close the socket, and reconnect uses the cursor.

## 15 architecture and system-design questions

36. **How does replay prevent missing deliveries?** The client sends `since`; the server replays every persisted ball after it in order.
37. **How is the replay/live race handled?** `OrderedFeed` captures a boundary, buffers newer live events, then flushes in order.
38. **Why persist before broadcasting?** Every visible ball must be recoverable after disconnect.
39. **What is the outbox?** A committed ball creates publication work that retries after Redis failure.
40. **Why is Redis not storage?** Pub/sub is transient; PostgreSQL history is durable and replayable.
41. **What does the simulator lease do?** A Redis TTL key prevents multiple instances advancing `demo` simultaneously.
42. **How do instances share events?** Each broadcasts locally and Redis pub/sub forwards to the other instance.
43. **What breaks first at 100,000 fans?** WebSocket connection memory and fan-out CPU/network.
44. **How would you scale?** Add hub instances, affinity-aware load balancing, Redis fan-out, backpressure and metrics.
45. **Why not broadcast before commit?** It could expose a ball that later rolls back and cannot be replayed.
46. **Why did public latency exceed one second?** The timestamp precedes the Neon transaction; free-tier wake-up and persistence latency were included.
47. **Why were local tests faster?** They use local processes/adapters and exclude hosted Render/Neon latency.
48. **What happens to a slow client?** It is closed when the buffered amount exceeds the safety bound.
49. **How are errors normalized?** Express returns safe 400/413/503 responses without internal details.
50. **What happens after restart?** PostgreSQL hydration restores state and the next sequence continues from storage.

## 10 AI integration questions

51. **How is commentary generated?** `generateCommentary` sends structured delivery facts asynchronously.
52. **How is hallucination prevented?** Facts are restricted and output must match validated canonical options.
53. **Is fallback AI?** No; it is `generated:false` and `provider:deterministic-fallback`.
54. **What happens on HTTP 429?** Diagnostics record it, OpenRouter enters cooldown, and the ball uses honest fallback.
55. **Does AI block scoring?** No; scoring and broadcast finish before commentary.
56. **Why does moderation fail closed?** Provider failure must not silently allow unchecked abuse.
57. **How does Ask use AI?** Current Ask uses deterministic grounded rendering rather than free-form guessing.
58. **What do diagnostics expose?** Provider/model/status/error category/time, never secrets or response bodies.
59. **Why is M6 partial?** The existing free quota cannot guarantee genuine output for every continuous ball.
60. **What would complete M6?** Approved sustainable AI capacity plus measured production verification.

## 10 testing, security and deployment questions

61. **What passed locally?** 93/93 regression tests, production build, lint and high-severity audit.
62. **What did public load show?** 250/250 events arrived across 50 clients with no ordering defects.
63. **Did it meet one second?** No; the latest p50 was 1,360ms and p95 4,873ms.
64. **How are passwords protected?** bcrypt hashes them; plaintext is never stored.
65. **How are roles protected?** JWT verification and server-side admin middleware enforce them.
66. **How are secrets handled?** Environment variables/provider dashboards; examples contain placeholders only.
67. **What did the secret scan show?** No matching exposed API keys or private-key blocks.
68. **How are HTTPS/WSS provided?** Render terminates TLS; the browser uses `wss` for the public socket.
69. **What is the hosting limitation?** Free services can sleep and have limited compute; no SLA is claimed.
70. **Are test credentials exposed?** No reusable admin credentials are published; judges can use public signup.

## 5 limitation questions

71. **Why is push not verified?** VAPID is implemented, but production configuration was unavailable and `/api/push/config` is false.
72. **Why is offline cold reload partial?** Shell/assets and hydration work, but Chrome Playwright cold reload remains unreliable under offline emulation.
73. **Why is G1 local-only?** Redis tests pass locally, but two production instances were not deployed for verification.
74. **Why not claim 100%?** Evidence does not support full AI, one-second latency, push, offline reload or two-instance claims.
75. **What is the honest conclusion?** The core product is public and tested; submit it as ready with disclosed limitations.
