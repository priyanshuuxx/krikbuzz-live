# Development plan

## Completed in this workspace

- Greenfield repository and local run scripts
- Exact health/auth/match/balls/prediction/leaderboard/chat/ask/admin routes
- Fan/admin authorization boundary and deterministic scoring engine
- Durable local match state and continuous `demo` simulator
- Native WebSocket live feed with `since` replay, heartbeat, backpressure guard, and client gap cursor
- Responsive live-match UI with scorecard, feed, predictions, leaderboard, chat, assistant
- Manifest, service worker shell caching, offline sequence cursor
- Architecture, security, testing, and AI disclosure docs

## Newly verified evidence

- PostgreSQL schema/transactional ball writes, restart hydration, and outbox rows were exercised against a local PostgreSQL 16 container.
- Redis Pub/Sub and simulator lease were exercised with two backend processes; both WebSocket endpoints received the same ordered events.
- 1/10/50/100-client load harness runs completed with zero missing, duplicate, or out-of-order events.
- Redis interruption paused safely and resumed after service recovery.

## Pending or unverified

- External AI provider credentials and live model-call evidence
- VAPID browser delivery and browser accessibility/offline/voice audit
- Public repository/deployment and fresh-incognito production verification

## Honest blocker

GitHub CLI authentication is invalid in the workspace and no hosting account/credentials were supplied. No public repository or deployment is claimed.
