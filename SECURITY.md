# Security notes

- Email addresses are normalized and unique; public signup cannot choose a role.
- Passwords are bcrypt hashes and never included by `publicUser`.
- JWT verification and role checks occur on the server for every protected route.
- Login attempts are limited per normalized email; chat is limited to five messages per ten seconds per user.
- Chat text is rendered as React text, not HTML. A deterministic safety filter rejects common abuse and returns HTTP 422 before persistence.
- Request bodies are size-limited and WebSocket slow clients are disconnected when their send buffer is excessive.
- No secrets are committed. `.env` files are ignored and `.env.example` contains placeholders only.

Remaining limitations: the local persistence and rate limiter are single-process adapters; production should use PostgreSQL transactions and Redis atomic windows, validate WebSocket `Origin`, add structured redacted logging, and run dependency scanning in CI.
