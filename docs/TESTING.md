# Testing Guide

This document describes the test layers in the HuGR toolkit monorepo and how they run.

---

## 1. Unit tests

**What they cover:** handler logic, formatter utilities, schema validation, kernel internals.

**Location:** `packages/*/src/**/*.test.ts` and `packages/*/test/**/*.test.ts`

**Run command:**

```sh
# All packages
pnpm -r test

# Single package
pnpm -F @hugr/cloudflare test
pnpm -F @hugr/kernel test
```

**Framework:** Vitest. Time-sensitive tests use `vi.useFakeTimers({ toFake: ["Date"] })`. No real network calls.

**Reference count:** 8,538 passed / 1,928 credential-gated skips / 0 failed.

**CI stage:** Runs on every PR (`jobs.test` in `.github/workflows/ci.yml`). Must pass before merge.

---

## 2. Integration tests (with real credentials)

**What they cover:** each tool exercised against the real provider API using representative resource IDs.

**Location:** `packages/*/src/tools/__tests__/integration-*.test.ts`

**Guard pattern:**

```ts
describe.skipIf(!process.env.CLOUDFLARE_API_TOKEN)(
  "INTEGRATION — All 84 Cloudflare Tools (real API)",
  { timeout: 600_000 },
  () => { /* ... */ }
);
```

Suites are skipped automatically when the relevant env var is absent. This means the full test suite runs green in CI without credentials.

**Run manually:**

```sh
# Cloudflare (84 tools)
CLOUDFLARE_API_TOKEN=xxx \
  pnpm -F @hugr/cloudflare test src/tools/__tests__/integration-all-tools.test.ts

# Stripe (50 tools)
STRIPE_SECRET_KEY=sk_test_xxx \
  pnpm -F @hugr/stripe test src/tools/__tests__/integration-all-tools.test.ts
```

**CI stage:** NOT in the standard PR pipeline. Run manually, or in CI when real provider credentials are available.

---

## 3. Load tests

**What they cover:** sustained throughput and latency against one deployed (or `wrangler dev`) Worker.

**Location:** `scripts/load-test/`

- Runner: `scripts/load-test/run.sh`
- Scenarios: `scripts/load-test/k6-scenarios/*.js`

**Tool:** [k6](https://k6.io). Install: `brew install k6` (macOS) or `apt install k6` (Ubuntu).

**Run command:**

```sh
# Start Worker
cd packages/cloudflare && pnpm dev

# Load test (from repo root)
./scripts/load-test/run.sh                            # read-heavy, localhost
./scripts/load-test/run.sh read-heavy https://my.worker.dev
```

**Scenarios:**

| Scenario | Target | Duration |
|---|---|---|
| `read-heavy` | 100 RPS constant | 5 min (+ 30 s ramp) |

**SLA thresholds enforced by k6:**

| Metric | Threshold |
|---|---|
| `tool_duration_ms` p99 | < 2 000 ms |
| `tool_error_rate` | < 1 % |
| `http_req_failed` | < 1 % |

k6 exits with code 99 on threshold breach — CI can gate on `$?`.

**Output:** stdout summary + `dist/load-test-report.json` (full k6 JSON metrics).

**CI stage:** Run manually against a deployed or `wrangler dev` Worker. Not in the PR pipeline (requires a live Worker endpoint).

---

## 4. CI stage mapping

| Stage | Trigger | Tests |
|---|---|---|
| **PR** | every push / PR | Unit (`pnpm -r test`) + typecheck |
| **Manual** | on demand | Integration (real provider creds) |
| **Manual** | on demand | Load test (`./scripts/load-test/run.sh`) |

The wire protocol for a deployed Worker is standard MCP JSON-RPC 2.0 — a `tools/call` POST to `<base_url>`. See `packages/kernel/src/mcp/server.ts` for the full lifecycle (CORS → auth → dispatch → validate → buildProvider → handler → graceful degradation).
