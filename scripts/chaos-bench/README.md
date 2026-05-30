# BENCH-CHAOS — Chaos Engineering / Fault Injection

8 fault-injection scenarios that test graceful degradation under adversarial conditions.

## Scenarios

| ID | Name | What it tests |
|---|---|---|
| CH-01 | Random provider failure | 5-mode chaos (timeout/econnreset/500/malformed/partial) under sustained load |
| CH-02 | Kernel state corruption | RL store reset mid-load; aggressive GC (100ms interval) during load |
| CH-03 | Sustained memory pressure | 100KB–1MB mixed response bodies for 60s; RSS slope + GC recovery |
| CH-04 | Time skew + clock manipulation | `Date.now()` forward +1hr / backward -30min; backward-clock safety |
| CH-05 | Concurrent worker isolation | 4 in-process `createServer` instances; RL store independence (W12-RL-CLOSURE) |
| CH-06 | Slow loris | 50 drip-feed connections (1 byte/100ms) + 200 normal requests concurrently |
| CH-07 | Schema-reject flood | 10K Zod-invalid requests; clean 400s, RL still counts, no ZodError leak |
| CH-08 | Cascading dependency failure | Provider cascade (all-fail) + manifest server 503; clean errors, no retry storm |

## Running

```sh
pnpm bench:chaos                       # run all 8
pnpm bench:chaos -- --only ch01,ch03   # run specific
pnpm bench:chaos -- --skip ch06        # skip specific

# Individual scenarios
pnpm tsx scripts/chaos-bench/scenarios/ch01-random-provider-failure.ts
```

## Results

Raw JSON is written to `scripts/load-test/results/ch0N-*.json`.

Aggregate findings in `docs/architecture/CHAOS_BENCHMARKS.md`.
