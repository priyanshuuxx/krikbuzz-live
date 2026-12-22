# Krikbuzz Live — 20-minute mock AI walkthrough

Use this as a rehearsal: answer aloud first, then compare with the model answer.

## 0:00–1:00 — introduction

**Question:** What did you build?

**Model answer:** Krikbuzz Live is a mobile-first realtime cricket match centre. A Node server owns deterministic scoring, PostgreSQL stores every ball, WebSockets deliver ordered events, Redis coordinates instances and rate limits, and React renders the centre. Predictions, moderated chat, grounded Ask and asynchronous AI commentary make it interactive.

## 1:00–3:00 — product walkthrough

Show the live score, sequence number, ball feed, scorecard, predictions, leaderboard, fan discussion and Ask the Match. Explain that `demo` is simulated but uses the same persisted, replayable contract as a live feed.

**Follow-up:** What should a judge do?  
**Answer:** Open the public URL, observe the score, create a fan account if desired, submit a prediction, ask a supported question and inspect reconnect/fallback behavior.

## 3:00–6:00 — architecture

**Question:** Walk through the architecture.

**Model answer:** `main.jsx` is the React client. REST loads snapshots and mutations; the native WebSocket receives balls. `server.js` handles routes, auth, simulation and upgrades. `engine.js` is pure scoring logic. `db.js` handles PostgreSQL transactions and the outbox. `redis.js` handles pub/sub, the simulator lease and distributed limits. Render hosts Node, Neon stores PostgreSQL and Upstash provides Redis.

**Follow-up:** Why not calculate scores in the browser?  
**Answer:** The browser is untrusted and can be stale. The server calculates and persists the authoritative state.

## 6:00–9:00 — replay and durability

**Question:** How does reconnect replay prevent missing deliveries?

**Model answer:** The client stores its last sequence and connects with `since`. The server reads persisted `ball_events` after that cursor in order. `OrderedFeed` buffers live events above the replay boundary, then flushes them. Duplicates are ignored.

**Follow-up:** Why persist before broadcasting?  
**Answer:** Every visible ball must be recoverable after disconnect. Broadcasting first could show an event that was never committed.

**Code exercise:** Point to `saveBall`, WebSocket `since` handling in `server.js`, and `OrderedFeed` in `realtime.js`.

## 9:00–11:00 — scoring and predictions

**Question:** How are wides and prediction races handled?

**Model answer:** `applyDelivery` counts legal balls separately from extras. Prediction writes lock the match, check whether the over started, and use a unique key. Settlement awards 10 exact or 3 adjacent points idempotently.

## 11:00–13:30 — AI and safety

**Question:** How do you prevent hallucinations?

**Model answer:** Commentary receives structured delivery facts and must pass strict validation. Ask uses a closed intent registry and deterministic stored facts, not arbitrary SQL. Invalid provider output becomes labeled fallback. Moderation fails closed.

**Follow-up:** What happens on HTTP 429?  
**Answer:** Diagnostics record the rate limit, OpenRouter enters cooldown, and the live ball continues with `generated:false` fallback. I never call fallback AI output.

## 13:30–15:30 — performance and limitations

**Question:** Why did public latency exceed one second?

**Model answer:** The event timestamp is created before the Neon persistence transaction. Free-tier wake-up and transaction latency affected the first delivery; later deliveries were about 1.3–1.8 seconds. Latest p50 was 1,360ms and p95 4,873ms. Broadcasting before persistence would violate durability, so the limitation is disclosed.

## 15:30–17:30 — scaling and recovery

**Question:** What breaks first at 100,000 fans?

**Model answer:** WebSocket connection memory and fan-out capacity. I would add scaled hubs, affinity-aware load balancing, Redis fan-out, backpressure, metrics and capacity tests. That is future design, not a claim about the current free deployment.

**Follow-up:** What if Redis fails?  
**Answer:** PostgreSQL remains authoritative; the outbox retries publication after Redis recovers.

## 17:30–20:00 — close

**Question:** What is complete?

**Model answer:** The core product is public and working; 93/93 regression tests pass, and public 50-client delivery had zero missing, duplicate or out-of-order events. I disclose that AI quota, one-second latency, production push, offline cold reload and two-instance production verification remain limitations.

## Practice exercises

1. Trace one ball through `server.js`, `engine.js`, `db.js`, `redis.js` and `main.jsx`.
2. Explain the three most important PostgreSQL relationships.
3. Explain the exact meaning of `generated:false`.
4. Point to the code that rejects a prediction after an over starts.
5. Explain why an LLM cannot answer “top scorer” from memory.
