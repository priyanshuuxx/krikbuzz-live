# Krikbuzz Live — learning roadmap

## Recommended order

1. Read the 60-second introduction in `WALKTHROUGH_GUIDE.md` aloud three times.
2. Trace one delivery through `server.js`, `engine.js`, `db.js`, `redis.js` and `main.jsx`.
3. Practice the seven organizer questions in `MOCK_WALKTHROUGH.md`.
4. Use `INTERVIEW_QUESTIONS.md` for spaced repetition.
5. Run only documented checks and report only observed results.

## Two-hour rapid preparation

- **0–20 min:** Memorize the introduction, problem, live URL and three user flows.
- **20–45 min:** Map `engine.js`, `server.js`, `db.js`, `redis.js`, `realtime.js`, `ai.js` and `main.jsx`.
- **45–70 min:** Trace simulator → scoring → PostgreSQL commit → local broadcast → Redis → React state.
- **70–95 min:** Practice replay, hallucination prevention, scale, latency, persistence-before-broadcast and HTTP 429 answers.
- **95–120 min:** Memorize evidence: 93/93 local regression; 250/250 public events; zero ordering defects; p50 1,360ms; p95 4,873ms; 0% within one second; AI 429; push unconfigured; offline partial.

## One-day comprehensive preparation

**Morning:** Read the engine and server routes. Explain auth, bcrypt, JWT, roles, validation, prediction locking, chat limits and Ask’s intent registry.

**Afternoon:** Read the PostgreSQL schema and transaction code. Draw `matches → ball_events`, `users → predictions`, `users → chat_messages` and `outbox_events`.

**Evening:** Read `ai.js`, `sw.js`, provider tests, browser tests and load harness. Practice separating live, local-only, partial and blocked evidence.

## Three-day advanced preparation

**Day 1 — code fluency:** Annotate one complete delivery and every failure path.

**Day 2 — system design:** Design a future 100,000-fan architecture with hubs, partitions, backpressure, metrics and replay retention. Label it future work.

**Day 3 — interview simulation:** Run `MOCK_WALKTHROUGH.md` twice: once without notes, once while pointing to exact files.

## Do not say

- Do not call deterministic fallback AI commentary.
- Do not claim the public one-second target passed.
- Do not claim production push is configured.
- Do not claim two production instances were tested.
- Do not guarantee Render uptime through January 31.
- Do not expose admin passwords, API keys or VAPID private keys.
