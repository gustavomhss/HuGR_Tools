# Load Test Framework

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
