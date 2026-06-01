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
pnpm bench:chaos -- --fail-on-warn     # treat WARN as a failure (exit 1)

# Individual scenarios
pnpm tsx scripts/chaos-bench/scenarios/ch01-random-provider-failure.ts
```

## Verdict

Each scenario self-reports a `result=PASS|WARN|FAIL` headline (and the same in
its JSON artifact), derived from its own pass conditions — no hung requests
(CH-01), bounded RSS (CH-03/06), clean schema rejects (CH-07), no retry storm
(CH-08), etc. The runner parses that headline and aggregates:

- **scenario crashes** (non-zero exit) → `FAIL`
- **scenario exits 0 but prints no verdict** → `FAIL` (never a silent pass)
- **suite verdict** = the worst scenario verdict

`FAIL` exits `1`; `WARN` exits `0` unless `--fail-on-warn` (or `"failOnWarn": true`
in [`../load-test/slo-gate.json`](../load-test/slo-gate.json), which the chaos
runner shares for that policy). Per-scenario metric thresholds (e.g. CH-03's
relaxed RSS ceiling) live in `slo-gate.json` under `scenarioOverrides` keyed by
scenario id (`ch01`, `ch03`, …).

### Live target (`--target`)

```sh
pnpm bench:chaos -- --target https://hugr.<account>.workers.dev
```

The 8 scenarios inject faults by booting an in-process worker-host with chaos
env toggles (`PROVIDER_CHAOS`, time-skew, slow-loris sockets) that a deployed
Worker cannot be coerced into honouring. Running chaos against a live URL
therefore needs **chaos-instrumented staging builds** — a blocker. `--target`
is accepted today and forwarded as `HUGR_CHAOS_TARGET` for forward-compat, but
is a no-op until those builds exist.

## Results

Raw JSON is written to `scripts/load-test/results/ch0N-*.json`.

Aggregate findings in `docs/architecture/CHAOS_BENCHMARKS.md`.
