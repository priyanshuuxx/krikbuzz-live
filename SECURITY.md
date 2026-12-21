# Security notes

## Current controls

- Passwords are bcrypt hashes; JWTs require a production secret and expire after seven days.
- Public signup always creates the `fan` role; admin simulation requires server-side authorization.
- Emails are normalized, login attempts are rate limited, and prediction writes use transaction/unique-key protection.
- Chat is normalized, length-bounded, rate limited, and denied when moderation is unavailable or returns anything other than `ALLOW`.
- Ask the Match uses a closed intent registry and never executes user-supplied SQL, tools, or arbitrary prompts.
- PostgreSQL writes use parameterized queries and transactional ball/outbox persistence.
- Redis scripts provide atomic simulator leasing and server-time rate limiting.
- JSON fallback writes use a temporary file, rename, and mode `0600`.
- Push subscriptions are validated and deletion is ownership-scoped.
- `.env`, local data, coverage, and build output are ignored; no secrets are committed.

## Release checklist

Before deployment, provide a long random `JWT_SECRET`, admin credentials, `DATABASE_URL`, `REDIS_URL`, and VAPID keys through the host secret manager. Terminate TLS at the edge, use WSS, restrict database/Redis network access, rotate credentials, and configure backups/retention for match history.

External provider calls, hosted HTTPS, and real push delivery remain unverified in this workspace. See [TESTING.md](TESTING.md) and [FINAL_AUDIT.md](FINAL_AUDIT.md) for the evidence boundary.
