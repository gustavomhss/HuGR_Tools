# Testing Guide

This document describes all four test layers in the HuGR toolkit monorepo and specifies which run in which CI stage.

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

**Framework:** Vitest. Time-sensitive tests use `vi.useFakeTimers({ toFake: ["Date"] })` (DEBT-2/3/5 lesson). No real network calls.

**Current count:** 5 978 tests, 0 failures, ~1 558 skipped (integration suites).

**CI stage:** Runs on every PR (`jobs.test` in `.github/workflows/ci.yml`). Must pass before merge.

---

## 2. Integration tests (with real credentials)

**What they cover:** each tool exercised against the real provider API using actual resource IDs from the codegen pipeline.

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

**CI stage:** NOT in the standard PR pipeline. Runs manually or in Phase 3 (`P3-SMOKE-ALL`) after real credentials are available. See `docs/GOLIVE_ROADMAP.md §0`.

---

## 3. Smoke tests

**What they cover:** a curated 10–15% sample of each bundle's tools exercised over HTTP against a locally-running `wrangler dev` server. No real CF account needed — `HUGR_DEV_MODE=true` bypasses auth.

**Location:** `scripts/smoke/`

- Runner: `scripts/smoke/runner.ts`
- Manifests: `scripts/smoke/manifests/<bundle>.json`

**Run command:**

```sh
# Start the bundle
cd packages/cloudflare && pnpm dev   # binds :8787

# In another terminal
pnpm smoke cloudflare
pnpm smoke stripe
pnpm smoke aws-s3
```

**Manifest entry shape:**

```json
{
  "tool": "cf_zone_readiness_check",
  "args": { "domain_name": "example.com", "account_id": "abc" },
  "must_include": ["zone"],
  "must_not_include": ["Bearer", "api_token"],
  "timeout_ms": 20000
}
```

`must_not_include` acts as a secret-leak guard — if any credential fragment appears in the response the entry fails immediately.

**Exit codes:** 0 = all pass, 1 = any fail/timeout, 2 = runner crashed.

**CI stage:** P2-PILOT-DEPLOY — runs against the staging Worker after  (wrangler) lands and a a staging account is available. Not in the PR pipeline (requires a live Worker endpoint).

**Wire protocol:** standard MCP JSON-RPC 2.0 POST to `<base_url>`:

```json
{ "jsonrpc": "2.0", "id": 1, "method": "tools/call",
  "params": { "name": "<tool>", "arguments": { ... } } }
```

See `packages/kernel/src/mcp/server.ts` for the full lifecycle (CORS → auth → dispatch → validate → buildProvider → handler → graceful degradation).

---

## 4. Load tests

**What they cover:** sustained throughput and latency against one deployed (or wrangler-dev) Worker.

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

**CI stage:** P2-PILOT-DEPLOY — run manually against the staging Worker. Not in the PR pipeline. Add to CD after cutover as a post-deploy canary check.

---

## 5. CI stage mapping

| Stage | Trigger | Tests |
|---|---|---|
| **PR** | every push / PR | Unit (`pnpm -r test`) |
| **Merge to master** | after PR merges | Unit + typecheck |
| **P2-PILOT-DEPLOY** | manual (pre-cutover) | Smoke (`pnpm smoke cloudflare`) |
| **P2-PILOT-DEPLOY** | manual (pre-cutover) | Load test (`./scripts/load-test/run.sh`) |
| **P3-SMOKE-ALL** | manual (Phase 3) | Integration (real provider creds) |
| **Cutover** | manual | Full smoke across all 37 bundles |

---

## 6. Adding a new bundle's smoke manifest

1. Identify 10–15% of the bundle's tools from `packages/<bundle>/src/manifest.ts`.
2. Create `scripts/smoke/manifests/<bundle>.json` — copy `cloudflare.json` as a template.
3. Choose sample args that are representative but not destructive (read-only operations only).
4. Add `must_not_include` patterns for any credential substrings the provider uses.
5. Run `pnpm smoke <bundle>` against a `wrangler dev` instance to validate.

Reference manifests: `scripts/smoke/manifests/cloudflare.json` (13 entries, 84 tools), `stripe.json` (8 entries, 50 tools), `aws-s3.json` (7 entries, 16 tools).
