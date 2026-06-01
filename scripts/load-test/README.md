# Load Test Framework

Two harnesses are provided:

1. **Node-native harness** (`worker-host.ts` + `runner.ts`) — zero extra install, self-contained. Boots a real kernel server with a mocked Cloudflare provider and hammers it with concurrent fetch loops. One command: `pnpm loadtest`.
2. **k6 harness** (`k6-scenarios/`) — requires k6 install, richer metrics export. Targets a running `wrangler dev` or deployed Worker.

---

## Node-native harness (recommended for local runs)

Local-only — runs a kernel server on `127.0.0.1:8787` backed by a mocked Cloudflare provider and hammers it with N concurrent users. No extra install beyond the repo's existing deps (`tsx`).

### Run all scenarios (one command)

```sh
pnpm loadtest
```

### Run a single named scenario

```sh
pnpm loadtest -- --scenario "tools/call burst 1000 users"
```

### Point at a live target (skip the in-process worker-host)

```sh
# canonical flag
pnpm loadtest -- --target https://hugr-cloudflare.<account>.workers.dev
# --host is kept as a backwards-compatible alias
pnpm loadtest -- --host http://127.0.0.1:8787
```

When `--target` (or `--host`) is given the runner does **not** spawn the mock
worker-host — it hammers the URL you pass. Against a real Worker the tokens are
the inline-JWT fixtures (`makeToken`); a live target with real auth will reject
them unless you point it at a staging build that trusts the load-test signer.
**Running against a live target is gated on a deployed staging/prod URL** (see
the campaign's U-1/U-3/U-5 unblocks) — until then the harness self-hosts the
mock so the wiring is push-button.

### CI-strict mode (treat WARN as a failure)

```sh
pnpm loadtest -- --fail-on-warn          # WARN verdict also exits 1
```

### What it measures

For each scenario in `fixtures/scenarios.json`:

| Metric | Description |
|---|---|
| **rps** | Requests per second (wall-clock) |
| **p50 / p95 / p99** | Latency percentiles in ms |
| **error rate** | Fraction of non-2xx / non-rate-limited responses |
| **rate-limited count** | Requests that hit the kernel rate-limit (expected on the stress scenario) |
| **RSS start/mid/end** | Process RSS in MB — reveals memory growth in rate-limit Map, CB state, manifest cache |

### Scenarios (`fixtures/scenarios.json`)

| Name | Connections | Duration | Purpose |
|---|---|---|---|
| `tools/list cold start` | 1 | 5 s | Manifest cache + Zod schema cold path |
| `tools/call sustained 100 users` | 100 | 30 s | Full dispatch chain under sustained load |
| `tools/call burst 1000 users` | 1000 | 10 s | Peak throughput + rate-limit Map growth |
| `rate-limit stress (single user spam)` | 200 | 30 s | Rate-limit enforcement — single userId key |
| `tools/list vs tools/call mixed` | 50 | 20 s | Mixed workload, hot manifest cache |

### Pass/fail thresholds — the SLO gate

Verdicts are **not** hard-coded in the runner; they come from a single shared
gate file, [`slo-gate.json`](./slo-gate.json), evaluated by
[`lib/slo-gate.ts`](./lib/slo-gate.ts). The same gate drives `pnpm bench:chaos`.

Four metrics per scenario, each with a two-band threshold (`warn`, `fail`):

| Metric | Default `warn` | Default `fail` |
|---|---|---|
| `latencyP95Ms` | 800 ms | 2 000 ms |
| `latencyP99Ms` | 1 500 ms | 3 000 ms |
| `errorRate` | 1 % | 5 % |
| `rssGrowthMb` | 50 MB | 150 MB |

Banding (all metrics are "lower is better"):

| Level | Condition |
|---|---|
| `PASS` | `value <= warn` |
| `WARN` | `warn < value <= fail` |
| `FAIL` | `value > fail` |

A scenario's verdict is the **worst band across its metrics**; the run verdict
is the **worst scenario verdict**. `FAIL` exits `1`; `WARN` exits `0` unless
`--fail-on-warn` (or `"failOnWarn": true` in the gate) is set.

**Per-scenario overrides** live under `scenarioOverrides` in `slo-gate.json`
(keyed by scenario name). They relax thresholds where high tail latency or RSS
is inherent (1000-user burst, cold start) and **disable** the metric where it
would mislead — e.g. the rate-limit stress scenario sets `errorRate: null`
because rate-limited responses are expected and counted separately.

### Adding a scenario

Edit `fixtures/scenarios.json` — add an object following the schema of the existing entries:

```json
{
  "name": "my new scenario",
  "description": "What this tests",
  "method": "tools/call",
  "tool": "cf_zone_readiness_check",
  "params": { "domain_name": "example.com" },
  "connections": 50,
  "duration": 15,
  "token": "pro",
  "expectStatus": 200
}
```

Valid `method` values: `"tools/list"`, `"tools/call"`, `"mixed"` (alternates list/call per request).  
Valid `token` values: `"pro"`, `"free"`, `"single-user"` (fixed userId — stresses rate-limit Map).

### Architecture

```
pnpm loadtest
  └─ runner.ts
       ├─ spawns worker-host.ts (tsx/esm, port 8787)
       │     ├─ imports @hugr/kernel/mcp createServer
       │     ├─ imports @hugr/cloudflare tools (84 tools)
       │     ├─ installs MockCloudflareClient (returns fixture data, no HTTP)
       │     └─ wraps in node:http server (IncomingMessage ↔ Request adapter)
       ├─ waits for "kernel server listening" stdout line
       ├─ runs health check (tools/list)
       ├─ for each scenario:
       │     ├─ launches N concurrent fetch workers
       │     ├─ each worker loops until deadline
       │     └─ collects latencies, RSS samples
       └─ prints per-scenario table + summary
```

---

## k6 harness (CI / deeper metrics)

k6-based load test for HuGR toolkit bundles. Targets 100 RPS sustained for 5 minutes with p99 < 2 s and error rate < 1 %.

## Prerequisites

Install k6:

```sh
# macOS
brew install k6

# Ubuntu / Debian
sudo apt install k6

# Docker (no local install needed)
docker run --rm -i grafana/k6 run - < scripts/load-test/k6-scenarios/read-heavy.js
```

Full docs: https://k6.io/docs/getting-started/installation

## Quick start

```sh
# 1. Start wrangler dev (or point at a deployed Worker)
cd packages/cloudflare && pnpm dev

# 2. Run the load test (from repo root)
./scripts/load-test/run.sh

# 3. View report
cat dist/load-test-report.json | jq '.metrics.tool_duration_ms.values'
```

## Options

```sh
./scripts/load-test/run.sh [scenario] [base_url]

# Defaults:
#   scenario  = read-heavy
#   base_url  = http://localhost:8787  (SMOKE_BASE_URL env overrides)
```

## Scenarios

| File | Description | Target |
|---|---|---|
| `read-heavy.js` | Read-only tool calls, constant 100 RPS, 5 min | p99 < 2 s, errors < 1 % |

## Output

- **Stdout** — k6 formatted summary with threshold results
- **`dist/load-test-report.json`** — full k6 JSON metrics (written via `--out json`)

## SLA thresholds (configured in each scenario)

| Metric | Threshold |
|---|---|
| `tool_duration_ms` p99 | < 2 000 ms |
| `tool_error_rate` | < 1 % |
| `http_req_failed` | < 1 % |

k6 exits with code 99 if any threshold is breached — CI can check `$?`.

## Adding a new scenario

Copy an existing scenario and adjust the `options` block:

```sh
cp scripts/load-test/k6-scenarios/read-heavy.js \
   scripts/load-test/k6-scenarios/mixed.js
# Edit: change tool payloads, RPS target, thresholds
./scripts/load-test/run.sh mixed
```
