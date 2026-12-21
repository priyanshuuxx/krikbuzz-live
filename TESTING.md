# Testing

## Commands

```bash
npm test       # pure engine contract tests
npm run check  # Node syntax + Vite production build
```

## Current evidence

The repository includes deterministic tests for legal deliveries, wides, no-balls, strike rotation, over text, prediction buckets, and adjacent-bucket scoring. The API contract is implemented under `/api` and the WebSocket uses the standard `ws` protocol.

Measured local WebSocket evidence:

| Clients | Balls | Missing | Duplicates | Out of order | p50 | p95 | p99 | Max |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 1 | 20 | 0 | 0 | 0 | 3ms | 4ms | 5ms | 5ms |
| 10 | 20 | 0 | 0 | 0 | 4ms | 6ms | 6ms | 6ms |
| 50 | 100 | 0 | 0 | 0 | 3ms | 6ms | 9ms | 21ms |
| 100 | 100 | 0 | 0 | 0 | 6ms | 8ms | 9ms | 11ms |

The 50-client run observed 5,000 client-ball deliveries; the 100-client run observed 10,000. Raw frames and summaries are in `tests/load/results/`, and the command is reproducible with `SIM_INTERVAL_MS=40 BASE_URL=http://127.0.0.1:3000 CLIENTS=50 BALLS=100 node tests/load/harness.js`.

Database/Redis evidence: PostgreSQL and Redis containers were started locally; two backend instances connected to both, and clients on ports 3011/3012 received the identical ordered sequence `[1736,1737,1738,1739,1740]`. A database restart rehydrated 110 persisted balls after a pre-restart observation of 103. A Redis stop/restart paused safely at sequence 1828 and recovered to 1862 after reconnect.

Not yet verified in this environment: public HTTPS deployment, real external LLM calls, actual browser push notification delivery, and full browser offline/voice interaction. These remain explicitly unverified rather than represented as passing results.
