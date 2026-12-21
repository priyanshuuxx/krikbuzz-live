# Final engineering audit

## Result

The core Krikbuzz Live product is locally verified and recruiter-demo ready. It is not represented as hosted production-ready because HTTPS/WSS deployment, live external AI, native push delivery, hosting cost evidence, and the organizer’s undefined G1/G2 rubric remain external blockers.

## Evidence

- 100 tests passed in the final combined local run.
- Coverage: 88.89% lines, 78.73% branches, 83.82% functions in the final API/infrastructure run.
- Browser: Chromium executed all 9 scenarios; 7 passed. Two offline-reload assertions remain blocked by Playwright network emulation not serving the cached shell.
- Infrastructure: PostgreSQL/Redis two-instance, rollback, lease expiry, outage recovery, and restart hydration passed.
- Load: 50/50 connections, 5,000 deliveries, zero missing/duplicate/out-of-order events, p50 5ms, p95 8ms, p99 9ms, max 24ms, 4.116s total, 1,215 client-ball deliveries/second, 149,307,392-byte maximum RSS for the harness process.
- Dependency audit: zero reported vulnerabilities.

## Important fixes closed

Legal-ball batter statistics, wicket batter identity, strike rotation for extras, transactional ball/outbox writes, prediction locking, replay/live race handling, reconnect cursor recovery, safe moderation, grounded Ask, three-summary generation, responsive overflow, offline shell fallback, production Compose secret handling, WebSocket origin/admission controls, rate limits, pool error handling, safe push parsing, and graceful SIGTERM/SIGINT shutdown.

## Remaining blockers

1. Deploy behind TLS with managed PostgreSQL/Redis and verify the public URL.
2. Provide an authorized Groq/OpenRouter key for live provider and cost/quota evidence.
3. Verify real VAPID delivery in a supported browser; the current environment denied permission.
4. Obtain the official G1/G2 definitions and confirm five-day/history/date-window rules.
5. Publish the final commit to the authorized GitHub repository and manually complete the competition form.

## Deployment evaluation

The best compatible free-tier path is Render Free for the Node API/WebSocket service, Neon Free for PostgreSQL, and Upstash Redis Free for Redis. Render supports WebSockets but sleeps after 15 minutes without inbound HTTP/WebSocket traffic; Neon Free scales to zero and has bounded compute/storage/egress; Upstash Free is bounded to 250 MB, 10 GB bandwidth, and 500K commands/month. These limits are suitable for a demo, not an always-on production promise. No provider account was authorized in this workspace, so no live URL or deployed push evidence is claimed.
