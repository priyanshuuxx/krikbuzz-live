# Security notes

- Email addresses are normalized and unique; public signup cannot choose a role.
- Passwords are bcrypt hashes and never included by `publicUser`.
- JWT verification and role checks occur on the server for every protected route.
- Login attempts are limited per normalized email; chat is limited to five messages per ten seconds per user.
- Chat text is rendered as React text, not HTML. A deterministic safety filter rejects common abuse and returns HTTP 422 before persistence.
- Request bodies are size-limited and WebSocket slow clients are disconnected when their send buffer is excessive.
- No secrets are committed. `.env` files are ignored and `.env.example` contains placeholders only.

Remaining limitations: the local persistence and rate limiter are single-process adapters; production should use PostgreSQL transactions and Redis atomic windows, validate WebSocket `Origin`, add structured redacted logging, and run dependency scanning in CI.

## Latest review evidence

- `npm audit --omit=dev --audit-level=high --json`: 0 high/critical vulnerabilities after removing the unused vulnerable Zod dependency.
- Repository secret-pattern scan for API-key/private-key formats: no matches.
- Two-instance Redis/PostgreSQL run: no duplicate simulator writer observed; both instances received the same ordered sequence.
- Residual risks: no WebSocket origin allowlist is configured, login throttling is still process-local, and external provider/VAPID secrets were not available for live verification.
