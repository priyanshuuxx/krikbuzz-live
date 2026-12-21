# Judge demo walkthrough

## Five-minute path

1. Run `npm run dev`, open the direct match-centre route, and point out the explicit `DEMO MATCH`/simulated label.
2. Show the score, legal-ball overs, extras, wickets, target/RRR, current bowler, recent-ball chips, and the ordered feed updating every delivery.
3. Create a fan account, submit one next-over prediction, then show prediction history and leaderboard settlement after the over closes.
4. Send normal and abusive chat. Normal text broadcasts; abusive text receives a safe 422 and is not persisted.
5. Ask “What is the current score?”, “Who has the most runs?”, “What is the required run rate?”, and an unsupported/injection-style question. Explain that every answer is drawn from verified match state or refused.
6. At innings end, open Analysis and show exactly three grounded highlights. Commentary is visibly marked as deterministic fallback when no provider key is configured.

## Engineering proof points

- Start two API instances against PostgreSQL and Redis, connect one WebSocket client to each, and show the same ordered sequence. The reproducible automated proof is `tests/integration/infra.test.js`.
- Stop Redis briefly, show delivery pause/outbox recovery, restart Redis, and show sequence continuity.
- Disconnect a browser, advance the match, reconnect with its stored cursor, and show replay without duplicates.
- Use browser offline mode, reload the shell, then restore the network and show catch-up from the last sequence.

## Honest boundaries

No external LLM key, hosted HTTPS/WSS URL, or real browser push provider was available for this workspace. Do not present local mocks, generated VAPID keys, or synthetic browser permission results as production delivery evidence.
