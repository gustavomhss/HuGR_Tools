# BENCH-OBS — Observability Quality Benchmark

Ten scenarios that inject realistic failure modes and measure whether the resulting
logs, metrics, and sink events give a production SRE enough signal to debug an
incident WITHOUT reading source code.

## Quick start

```sh
pnpm bench:obs                          # run all 10 scenarios
pnpm tsx scripts/obs-bench/runner.ts --only obs01,obs03
pnpm tsx scripts/obs-bench/scenarios/obs-01-provider-5xx.ts
```

## Architecture

- `host.ts` — in-process kernel boot with full sink capture (no subprocess needed)
- `runner.ts` — orchestrates all scenarios; reports PASS/FAIL per scenario
- `scenarios/obs-NN-*.ts` — individual scenario scripts

### Why in-process?

Unlike the load-test bench (which boots a subprocess), the obs-bench wires
the kernel directly so every `logSink`, `metricsSink`, and `auditSink` event is
captured into a typed array before assertions.  This gives zero-noise, exact
signal capture — there is no stdout scraping.

## Scenarios

| ID | Scenario | Key question |
|---|---|---|
| OBS-01 | Provider 5xx | Can SRE identify tool + provider + error status? |
| OBS-02 | Provider timeout | Is timeout vs. permanent failure distinguishable? |
| OBS-03 | Schema rejection | Field path in error? No PII leak from user input? |
| OBS-04 | Rate limit | RL events in sinks? User identifier hashed? |
| OBS-05 | Auth failure | auth_missing vs auth_invalid distinct? Bearer never leaks? |
| OBS-06 | Circuit breaker | CB state transitions logged/metered? |
| OBS-07 | Cross-pkg correlation | request_id propagated to all log layers? |
| OBS-08 | Sink coverage matrix | Which outcomes fire NO sink events? |
| OBS-09 | Metric cardinality | Any label that could OOM a metric backend? |
| OBS-10 | Log volume budget | MB/sec at 100 rps; monthly cost at $0.50/GB |

## Findings summary (see docs/architecture/OBSERVABILITY_BENCHMARKS.md)

- **HIGH**: Rate-limit events fire no sinks (silent for SRE)
- **HIGH**: Schema-rejection events fire no sinks (silent for SRE)
- **HIGH**: Circuit breaker not implemented (all failures hit provider)
- **MEDIUM**: ETIMEDOUT errors classified as "internal" — SRE cannot distinguish timeout from crash
- **MEDIUM**: `AuditEvent` type missing `requestId` — audit trail cannot be correlated by request
- **INFO**: Metric cardinality safe (3 labels: tool_name/plan/status; no user_id/request_id)
- **INFO**: Log volume 0.020 MB/s at 100 rps — well within budget
