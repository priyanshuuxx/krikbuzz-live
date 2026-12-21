# Testing

## Commands

```bash
npm test       # pure engine contract tests
npm run check  # Node syntax + Vite production build
```

## Current evidence

The repository includes deterministic tests for legal deliveries, wides, no-balls, strike rotation, over text, prediction buckets, and adjacent-bucket scoring. The API contract is implemented under `/api` and the WebSocket uses the standard `ws` protocol.

Not yet verified in this environment: browser screenshots at three sizes, 50-client latency/load measurements, two-process Redis fan-out, production database restart recovery, and actual browser push notification behavior. These are explicitly unverified rather than represented as passing results.
