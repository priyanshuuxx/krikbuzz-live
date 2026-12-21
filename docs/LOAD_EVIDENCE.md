# Sanitized local load evidence

Command: `BASE_URL=http://127.0.0.1:3010 CLIENTS=50 BALLS=100 node tests/load/harness.js`

| Metric | Result |
|---|---:|
| Connections opened | 50/50 |
| Server deliveries | 100 |
| Client-ball deliveries | 5,000 |
| Missing events | 0 |
| Duplicate events | 0 |
| Out-of-order events | 0 |
| Duration | 4.116s |
| Client-ball throughput | 1,215/s |
| P50 / P95 / P99 latency | 5ms / 8ms / 9ms |
| Maximum latency | 24ms |
| Harness maximum RSS | 149,307,392 bytes |

This is a local synthetic run against one API process. It demonstrates delivery correctness and a baseline resource measurement; it is not hosted capacity or an availability guarantee. PostgreSQL/Redis interruption, replay, and two-instance evidence is covered separately by `tests/integration/infra.test.js` and the API/browser suites.
