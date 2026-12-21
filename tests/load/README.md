# WebSocket load harness

`harness.js` is a reproducible native WebSocket load test for the live match feed. It uses the repository's installed `ws` client, performs an HTTP health check, reads a real match sequence cursor, and connects clients to:

```text
/ws?matchId=demo&since=<baseline sequence>
```

The harness waits for every client to observe the next `BALLS` sequence numbers. It records each raw WebSocket frame and computes per-client/per-ball server-timestamp-to-receive latency, p50, p95, p99, max, missing events, duplicate events, and out-of-order events. It does not synthesize events or replace unavailable measurements with zeros.

Run it from the repository root while the API is running:

```bash
BASE_URL=http://127.0.0.1:3000 CLIENTS=50 BALLS=10 node tests/load/harness.js
```

Supported environment variables:

- `BASE_URL` — API origin; default `http://127.0.0.1:3000`.
- `CLIENTS` — number of concurrent WebSocket clients; default `10`.
- `BALLS` — number of consecutive ball sequence numbers to observe; default `5`.
- `SINCE` — optional non-negative cursor. If omitted, the harness reads `/api/matches/<MATCH_ID>` and uses its current `seq` as the real baseline.
- `MATCH_ID` — match identifier; default `demo`.
- `CONNECT_TIMEOUT_MS` — per-client open timeout; default `5000`.
- `RUN_TIMEOUT_MS` — overall observation timeout; default `max(30000, BALLS * 4000 + 10000)`.

Each run writes both files under `tests/load/results/`:

- `raw-<run-id>.json` contains the exact received frame text, receive timestamps, and parsed event metadata.
- `summary-<run-id>.json` contains the measured aggregate and per-client/per-ball results.

The process exits nonzero when health/match preflight fails, a client cannot connect, a client closes early, or the target sequence is not observed before timeout. A completed run can still report nonzero missing, duplicate, or out-of-order counts; those are measurements in the summary, not fabricated pass/fail values.
