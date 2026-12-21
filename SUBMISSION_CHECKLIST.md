# Submission checklist

## Ready locally

- [x] README, architecture, security, testing, matrix, demo guide, and AI disclosure updated.
- [x] `npm test`, coverage/infrastructure, browser, build, lint, and dependency checks passed in the final verified run.
- [x] Screenshots and local load summaries generated.
- [x] No competition form submitted.

## Before submitting

- [ ] Verify the public GitHub URL and final commit hash.
- [ ] Add a hosted HTTPS/WSS URL and fresh-incognito smoke-test notes.
- [ ] Supply live-provider and VAPID evidence only if those services are actually authorized and working.
- [ ] Confirm the organizer’s G1/G2 definitions and date-window/five-day-history rules.
- [ ] Review the final submission description and manually submit the form.

## Short project description

Krikbuzz Live is a mobile-first cricket match centre with authoritative legal-ball scoring, durable PostgreSQL events, Redis multi-instance fanout, reconnect-safe WebSockets, predictions, moderated chat, grounded match Q&A, innings highlights, and an offline PWA shell. The core system is locally tested for concurrency, recovery, browser flows, and load; hosted deployment, live LLM calls, and native push remain explicitly environment-dependent.
