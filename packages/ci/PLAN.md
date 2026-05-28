# CI Visibility Package — Implementation Plan

## Overview

12 tools (3 FREE, 9 PRO) | 4 Datadog API methods (2 GET, 2 POST) | ~45 files | ~63 tests expected

**What makes this package different**: Multi-API composition, dual time-window analysis,
aggregate-to-CSV transformation, and derived metrics (success rates, deltas, readiness scores).
5 of the 12 tools perform intelligence that the Datadog UI cannot replicate in a single view.

---

## Architecture Decisions

### AD-01: POST for search/aggregate is READ-only (INV-S001 compliant)

POST `/v2/ci/pipelines/analytics/aggregate` and POST `/v2/ci/tests/analytics/aggregate`
are analytics queries, not mutations. Precedent: `aggregateSpans()` and `aggregateLogs()`
already use POST in the shared client. The `post()` method is already available.

### AD-02: Only 4 client methods needed (not 6)

The POST search endpoints (`/v2/ci/pipelines/events/search`, `/v2/ci/tests/events/search`)
are redundant — the GET list endpoints already support `filter[query]`, `filter[from]`,
`filter[to]`, and `sort`. POST search only adds `timezone`/`timeOffset` options, which
are not worth a separate method. Keep the surface minimal.

### AD-03: Aggregate tools construct POST body internally

Users pass high-level params (facet, timeframe, query). The handler builds the
full aggregate request body with compute[], filter, groupBy[] internally.
Users NEVER construct raw aggregate payloads.

### AD-04: Cursor-based pagination via `page[cursor]`

CI Visibility uses cursor pagination (not offset). The GET list endpoints return
`links.next` with a cursor. For simplicity, tools accept an optional `cursor` param
and return pagination info with the next cursor. First call omits cursor.

### AD-05: Multi-API tools call sequentially, not in parallel

Tools like `ci_health` call 2 aggregate endpoints. Sequential calls are simpler,
avoid partial failure complexity, and stay within the 30s tool timeout (each
aggregate typically < 3s). No parallel orchestration needed.

### AD-06: Duration normalization

CI pipeline durations are in nanoseconds. All tools normalize to human-readable
format ("1m 23s", "456ms") for CSV/YAML output and to milliseconds for numeric
comparisons. Helper function `formatDuration(ns)` handles this.

---

## PHASE 0: Shared Infrastructure Changes

Changes in `packages/shared/` that MUST land before any CI code.
T0.1 + T0.2 affect coupled types — execute atomically to avoid TS compile errors.

### T0.1 — Add `DatadogApiName` entries + extend `PaginationInfo`

**File**: `packages/shared/src/types/index.ts`

**Change 1**: Add to `DatadogApiName` union type:
```
"ci_pipelines" | "ci_tests"
```

**Change 2**: Add optional `cursor` field to `PaginationInfo`:
```typescript
export interface PaginationInfo {
  offset: number;
  limit: number;
  total: number;
  hasMore: boolean;
  cursor?: string;  // For cursor-based pagination (CI Visibility, etc.)
}
```
This is backward-compatible — existing packages ignore the new optional field.
CI list handlers set `cursor` from the API response's `links.next` after calling `enforceTokenBudget`.

### T0.2 — Add rate limits, cache TTLs, and FREE_TOOLS

**File**: `packages/shared/src/constants.ts`

```typescript
// RATE_LIMITS additions:
ci_pipelines: 120,   // Higher volume for event search
ci_tests: 120,       // Higher volume for event search

// CACHE_TTLS additions:
ci_pipelines: 60,    // 1 minute — CI data changes frequently
ci_tests: 60,        // 1 minute — CI data changes frequently

// FREE_TOOLS additions:
"ci_pipeline_list",
"ci_test_list",
"ci_health",
```

### T0.3 — Add 4 DatadogClient methods

**File**: `packages/shared/src/datadog/client.ts`

2 GET + 2 POST. All read-only (INV-S001).

```typescript
// --- CI Visibility Pipelines API ---

async listPipelineEvents(options?: {
  query?: string;
  from?: string;       // ISO 8601 or relative ("now-1h")
  to?: string;         // ISO 8601 or relative ("now")
  sort?: string;       // "timestamp" (asc) or "-timestamp" (desc)
  pageLimit?: number;  // Max events per page
  pageCursor?: string; // Cursor from previous response
}): Promise<unknown>
  → GET /v2/ci/pipelines/events
  → params: filter[query], filter[from], filter[to], sort, page[limit], page[cursor]

async aggregatePipelineEvents(body: Record<string, unknown>): Promise<unknown>
  → POST /v2/ci/pipelines/analytics/aggregate
  → body: { compute: [...], filter: {...}, group_by: [...], options?: {...} }

// --- CI Visibility Tests API ---

async listTestEvents(options?: {
  query?: string;
  from?: string;
  to?: string;
  sort?: string;
  pageLimit?: number;
  pageCursor?: string;
}): Promise<unknown>
  → GET /v2/ci/tests/events
  → params: filter[query], filter[from], filter[to], sort, page[limit], page[cursor]

async aggregateTestEvents(body: Record<string, unknown>): Promise<unknown>
  → POST /v2/ci/tests/analytics/aggregate
  → body: { compute: [...], filter: {...}, group_by: [...], options?: {...} }
```

**Implementation for list methods (GET with filter params):**
```typescript
async listPipelineEvents(options?: {
  query?: string; from?: string; to?: string;
  sort?: string; pageLimit?: number; pageCursor?: string;
}): Promise<unknown> {
  const params: Record<string, string> = {};
  if (options?.query !== undefined) params["filter[query]"] = options.query;
  if (options?.from !== undefined) params["filter[from]"] = options.from;
  if (options?.to !== undefined) params["filter[to]"] = options.to;
  if (options?.sort !== undefined) params["sort"] = options.sort;
  if (options?.pageLimit !== undefined) params["page[limit]"] = String(options.pageLimit);
  if (options?.pageCursor !== undefined) params["page[cursor]"] = options.pageCursor;
  return this.get("/v2/ci/pipelines/events", params);
}
```
`listTestEvents` follows the same pattern with path `/v2/ci/tests/events`.

**Implementation for aggregate methods (POST):**
```typescript
async aggregatePipelineEvents(body: Record<string, unknown>): Promise<unknown> {
  return this.post("/v2/ci/pipelines/analytics/aggregate", body);
}
```

### T0.4 — Verify ALL existing packages compile and tests pass

1. Run `tsc --noEmit` in each package — workspace-wide typecheck.
2. Run all test suites. Must be 0 regressions.

**GATE G0**: `DatadogApiName` type compiles across all packages, RATE_LIMITS/CACHE_TTLS
have all keys, FREE_TOOLS has 3 CI entries, client has 4 new methods, all existing tests pass.

---

## PHASE 1: Package Scaffold

### T1.1 — package.json

**File**: `packages/ci/package.json`

Clone monitors package.json. Name: `@hugr-datadog/ci`.

### T1.2 — tsconfig.json

**File**: `packages/ci/tsconfig.json`

Exact clone of monitors tsconfig.json (strict: true, noUncheckedIndexedAccess: true).

### T1.3 — vitest.config.ts

**File**: `packages/ci/vitest.config.ts`

Clone dashboards vitest.config.ts. Include path: `test/**/*.test.ts`
(FIXED path — relative to package, not monorepo root).

### T1.4 — index.ts (Worker entry)

**File**: `packages/ci/src/index.ts`

```typescript
// hugr-datadog-ci — CI Visibility MCP server

export default {
  async fetch(request: Request, env: Record<string, unknown>): Promise<Response> {
    const { handleRequest } = await import("./server.js");
    return handleRequest(request, env);
  },
};
```

### T1.5 — Create directory structure

```
packages/ci/
├── src/
│   ├── index.ts
│   ├── server.ts
│   ├── schemas/
│   │   └── index.ts
│   └── tools/
│       ├── helpers.ts
│       ├── descriptions.ts
│       └── [12 handler files]
└── test/
    └── tools/
        ├── testHelpers.ts
        └── [12 test files]
```

**GATE G1**: Directories exist. Scaffold files compile.

---

## PHASE 2: Schemas, Descriptions, Helpers

### T2.1 — Zod Schemas (12 tools)

**File**: `packages/ci/src/schemas/index.ts`

**New patterns** (vs dashboards):
- `timeframe` as ISO relative string (e.g., "1h", "24h", "7d") instead of fixed enum
- `query` as optional free-text search (Datadog CI query syntax)
- `facet` for aggregate tools (what to group by)
- `cursor` for cursor-based pagination
- `branch` / `baseline_branch` for comparison tools

Common: `detailField = z.enum(["concise", "detailed"]).default("concise")` reused in all 12 schemas.

Time strings: Datadog CI Visibility GET endpoints natively accept relative strings
("now-1h", "now-7d") in `filter[from]` and `filter[to]` parameters. No conversion needed.
Duration params (`recent_window`, `baseline_window`, `interval`) use short form ("24h", "7d", "1d")
and are validated with `.regex(/^\d+[mhd]$/)` to catch invalid input early.

| # | Schema | Params |
|---|--------|--------|
| 1 | `CiPipelineListInput` | `query?: string`, `from: string.default("now-1h")`, `to: string.default("now")`, `limit: int(1-100).default(30)`, `cursor?: string`, `detail` |
| 2 | `CiPipelineDetailInput` | `event_id: string.min(1)`, `detail` |
| 3 | `CiTestListInput` | `query?: string`, `from: string.default("now-1h")`, `to: string.default("now")`, `limit: int(1-100).default(30)`, `cursor?: string`, `detail` |
| 4 | `CiTestDetailInput` | `event_id: string.min(1)`, `detail` |
| 5 | `CiHealthInput` | `query?: string`, `from: string.default("now-24h")`, `to: string.default("now")`, `detail` |
| 6 | `CiRegressionDetectInput` | `query?: string`, `recent_window: string.default("24h")`, `baseline_window: string.default("7d")`, `detail` |
| 7 | `CiFlakyTestsInput` | `query?: string`, `from: string.default("now-7d")`, `to: string.default("now")`, `min_runs: int(1-1000).default(5)`, `detail` |
| 8 | `CiBottleneckAnalysisInput` | `query?: string`, `from: string.default("now-24h")`, `to: string.default("now")`, `detail` |
| 9 | `CiBranchCompareInput` | `branch: string.min(1)`, `baseline_branch: string.default("main")`, `from: string.default("now-7d")`, `to: string.default("now")`, `detail` |
| 10 | `CiTestSuiteHealthInput` | `query?: string`, `from: string.default("now-24h")`, `to: string.default("now")`, `detail` |
| 11 | `CiDeploymentReadinessInput` | `branch: string.min(1)`, `from: string.default("now-24h")`, `to: string.default("now")`, `detail` |
| 12 | `CiPipelineTrendsInput` | `query?: string`, `from: string.default("now-7d")`, `to: string.default("now")`, `interval: string.default("1d")`, `detail` |

### TOOL_SCHEMAS Registry

```typescript
export const TOOL_SCHEMAS = {
  ci_pipeline_list: CiPipelineListInput,
  ci_pipeline_detail: CiPipelineDetailInput,
  ci_test_list: CiTestListInput,
  ci_test_detail: CiTestDetailInput,
  ci_health: CiHealthInput,
  ci_regression_detect: CiRegressionDetectInput,
  ci_flaky_tests: CiFlakyTestsInput,
  ci_bottleneck_analysis: CiBottleneckAnalysisInput,
  ci_branch_compare: CiBranchCompareInput,
  ci_test_suite_health: CiTestSuiteHealthInput,
  ci_deployment_readiness: CiDeploymentReadinessInput,
  ci_pipeline_trends: CiPipelineTrendsInput,
} as const;

export type ToolName = keyof typeof TOOL_SCHEMAS;
```

### T2.2 — Descriptions (12 tools, each >= 400 chars)

**File**: `packages/ci/src/tools/descriptions.ts`

Same pattern as dashboards. Each description must include:
- Purpose + what question it answers
- Input parameters
- Output format (CSV columns / YAML keys)
- Use case scenarios
- Tier label (FREE/PRO)
- For multi-API tools: mention data sources combined

SAFETY_ANNOTATIONS exported (same as all packages).

### T2.3 — Helpers

**File**: `packages/ci/src/tools/helpers.ts`

```typescript
// Shared with dashboards/monitors:
export function formatTimestamp(ts: string | number): string { ... }
export function truncate(text: string, maxLen: number): string { ... }

// CI-specific:

/**
 * Formats nanosecond duration to human-readable string.
 * 0 → "0ms", 500000 → "0ms", 1500000 → "1ms",
 * 1500000000 → "1.5s", 90000000000 → "1m 30s", 3661000000000 → "1h 1m 1s"
 */
export function formatDuration(ns: number): string { ... }

/**
 * Computes percentage rate with 1 decimal place.
 * computeRate(85, 100) → "85.0%"
 * computeRate(0, 0) → "0.0%"  (guard against division by zero)
 */
export function computeRate(numerator: number, denominator: number): string { ... }

/**
 * Computes percentage delta between two values.
 * computeDelta(110, 100) → "+10.0%"
 * computeDelta(90, 100) → "-10.0%"
 * computeDelta(100, 0) → "N/A" (guard against zero baseline)
 */
export function computeDelta(current: number, baseline: number): string { ... }

/**
 * Builds time filter for aggregate requests.
 * Converts relative strings ("24h", "7d") to Datadog format ("now-24h", "now-7d").
 * If already in "now-Xh" format, passes through.
 */
export function buildTimeRange(from: string, to: string): { from: string; to: string } { ... }

/**
 * Parses duration string to milliseconds.
 * parseDurationToMs("24h") → 86400000
 * parseDurationToMs("7d") → 604800000
 * parseDurationToMs("30m") → 1800000
 * Validates against regex /^\d+[mhd]$/ — throws on invalid input.
 */
export function parseDurationToMs(duration: string): number { ... }

/**
 * Parses aggregate bucket response into typed rows.
 * Handles missing computes gracefully with 0 defaults.
 *
 * computeKeys maps Datadog's positional keys ("c0", "c1", ...) to named keys.
 * Example: parseBuckets(response, ["count", "avg_duration"])
 *   → "c0" becomes "count", "c1" becomes "avg_duration"
 * Order MUST match the compute[] array order in the aggregate request body.
 */
export function parseBuckets(
  response: unknown,
  computeKeys: string[],
): Array<{ by: Record<string, string>; computes: Record<string, number> }> { ... }
```

**GATE G2**: All 12 schemas parse, all descriptions >= 400 chars, helpers compile.

---

## PHASE 3: Handlers (12 tools)

### Handler Classification — 5 Patterns

| Pattern | Tools | Technique | API Methods |
|---------|-------|-----------|-------------|
| **GET list → CSV** | ci_pipeline_list, ci_test_list | Standard list handler | 1x GET |
| **GET filtered → YAML** | ci_pipeline_detail, ci_test_detail | Filter by event_id, extract attributes | 1x GET |
| **Aggregate → CSV** | ci_bottleneck_analysis | Build aggregate body, parse buckets → rows | 1x POST |
| **Dual-aggregate → CSV** | ci_test_suite_health | Two aggregates (stats + status breakdown), join by suite | 2x POST |
| **Dual-aggregate → CSV** | ci_flaky_tests | Two aggregate queries (retries + total), compute rates | 2x POST |
| **Multi-API → YAML** | ci_health (2x), ci_branch_compare (4x), ci_deployment_readiness (3x) | Multiple aggregate calls, combine results, compute derived metrics | 2-4x POST |
| **Dual time-window → CSV** | ci_regression_detect | Same aggregate for 2 windows × 2 queries (error + total) = 4 calls, compute deltas | 4x POST |
| **Timeseries → YAML** | ci_pipeline_trends | Two timeseries aggregates (total + errors), compute direction | 2x POST |

### Handler Specifications

---

#### T3.1 — `ciPipelineList` (FREE, CSV, GET)

**Question**: "What pipeline executions happened recently?"

**API**: `GET /v2/ci/pipelines/events`
**Response key**: `raw.data` (v2 envelope)

**CSV columns**: `id, pipeline_name, status, level, branch, duration, started_at`

**Row mapping**:
```
id         → event.id
pipeline_name → event.attributes.attributes["@ci.pipeline.name"] ?? event.attributes.attributes["@pipeline.name"] ?? ""
status     → event.attributes.attributes["@ci.status"] ?? "unknown"
level      → event.attributes.ci_level ?? "pipeline"
branch     → event.attributes.attributes["@git.branch"] ?? ""
duration   → formatDuration(event.attributes.attributes["@duration"] ?? 0)
started_at → formatTimestamp(event.attributes.attributes["@pipeline.start"] ?? event.attributes.timestamp ?? "")
```

**noDataError**: THROW if `data.length === 0`
**Truncation**: getMaxResults(detail)
**Hints**: "Found N pipeline events" / "Showing N of M pipeline events", status breakdown

**Pagination**: If response has `links.next`, include cursor in pagination info.

---

#### T3.2 — `ciTestList` (FREE, CSV, GET)

**Question**: "What test executions happened recently?"

**API**: `GET /v2/ci/tests/events`
**Response key**: `raw.data`

**CSV columns**: `id, test_name, suite, status, service, duration, branch`

**Row mapping**:
```
id         → event.id
test_name  → event.attributes.attributes["@test.name"] ?? ""
suite      → event.attributes.attributes["@test.suite"] ?? ""
status     → event.attributes.attributes["@test.status"] ?? "unknown"
service    → event.attributes.attributes["@test.service"] ?? ""
duration   → formatDuration(event.attributes.attributes["@duration"] ?? 0)
branch     → event.attributes.attributes["@git.branch"] ?? ""
```

**noDataError**: THROW if empty
**Truncation**: getMaxResults(detail)
**Hints**: "Found N test events", status breakdown (passed/failed/skipped)

---

#### T3.3 — `ciHealth` (FREE, YAML, Multi-API)

**Question**: "What's the overall health of my CI right now?"

**The aha moment tool** — one call = full CI picture.

**API calls** (sequential):
1. `aggregatePipelineEvents` — count, avg duration, status breakdown
2. `aggregateTestEvents` — count, pass/fail/skip breakdown, flaky count

**Aggregate request 1 (pipelines)**:
```json
{
  "compute": [
    { "aggregation": "count", "type": "total" },
    { "aggregation": "avg", "metric": "@duration", "type": "total" }
  ],
  "filter": { "query": "<user_query>", "from": "<from>", "to": "<to>" },
  "group_by": [{ "facet": "@ci.status", "limit": 10 }]
}
```

**Aggregate request 2 (tests)**:
```json
{
  "compute": [
    { "aggregation": "count", "type": "total" },
    { "aggregation": "avg", "metric": "@duration", "type": "total" }
  ],
  "filter": { "query": "<user_query>", "from": "<from>", "to": "<to>" },
  "group_by": [{ "facet": "@test.status", "limit": 10 }]
}
```

**YAML output keys**:
```yaml
time_range:
  from: "2024-01-01 00:00:00Z"
  to: "2024-01-02 00:00:00Z"
pipelines:
  total_runs: 150
  success_rate: "92.0%"
  avg_duration: "4m 23s"
  status_breakdown:
    success: 138
    error: 10
    canceled: 2
tests:
  total_runs: 3200
  pass_rate: "97.5%"
  avg_duration: "1.2s"
  status_breakdown:
    passed: 3120
    failed: 60
    skipped: 20
```

**noDataError**: If BOTH pipeline and test counts are 0 → throw. If only one is 0, include it with zero values.
**Hints**: "Pipeline success rate: 92.0%", "Test pass rate: 97.5%", "N pipeline failures in period"

---

#### T3.4 — `ciPipelineDetail` (PRO, YAML, GET filtered)

**Question**: "What happened in this specific pipeline run?"

**API**: `GET /v2/ci/pipelines/events` with `filter[query]=@evt.id:<event_id>` and `page[limit]=1`
**Response key**: `raw.data[0]` (first event matching ID)

**NOTE**: Datadog CI v2 uses `@evt.id` (not `@id`) as the attribute for event ID filtering.
If `@evt.id` does not work, fallback to fetching recent events and filtering client-side by `event.id`.

**Sentinel**: `!raw.data || raw.data.length === 0` → throw noDataError

**YAML output keys**:
```yaml
id: "abc-123"
pipeline_name: "build-and-deploy"
status: "error"
level: "pipeline"
url: "https://github.com/..."
provider: "github"
branch: "feature/auth"
commit_sha: "a1b2c3d"
tag: ""
repository_url: "https://github.com/org/repo"
author_email: "dev@company.com"
started_at: "2024-01-01 12:00:00Z"
finished_at: "2024-01-01 12:15:23Z"
duration: "15m 23s"
error_type: "exit_code"
node_name: "runner-1"
env: "production"
tags: ["team:platform", "env:prod"]
```

**Field extraction**: All from `event.attributes.attributes["@field.name"]` with `??` fallbacks.
**Hints**: "Pipeline status: error", "Duration: 15m 23s", "Branch: feature/auth"

---

#### T3.5 — `ciTestDetail` (PRO, YAML, GET filtered)

**Question**: "Why did this specific test fail?"

**API**: `GET /v2/ci/tests/events` with `filter[query]=@evt.id:<event_id>` and `page[limit]=1`
**Response key**: `raw.data[0]`

**NOTE**: Same `@evt.id` pattern as pipeline detail (see T3.4).

**Sentinel**: `!raw.data || raw.data.length === 0` → throw noDataError

**YAML output keys**:
```yaml
id: "test-456"
test_name: "test_checkout_flow"
suite: "integration.checkout"
status: "fail"
service: "checkout-service"
framework: "pytest"
language: "python"
branch: "feature/auth"
commit_sha: "a1b2c3d"
repository_url: "https://github.com/org/repo"
started_at: "2024-01-01 12:10:00Z"
duration: "3.2s"
error_message: "AssertionError: expected 200, got 500"
error_type: "AssertionError"
parameters: "{}"
is_new: false
is_retry: false
tags: ["team:checkout"]
```

**Hints**: "Test status: fail", "Duration: 3.2s", "Suite: integration.checkout"

---

#### T3.6 — `ciRegressionDetect` (PRO, CSV, Dual time-window)

**Question**: "What got worse in my CI recently?"

**Technique**: Run the SAME aggregate query for 2 time windows (recent vs baseline),
compute deltas per group. Regression = delta worse than threshold.

**API calls** (4x POST, sequential):
1. `aggregatePipelineEvents` — error count for **recent** window (`@ci.status:error` filter)
2. `aggregatePipelineEvents` — total count for **recent** window (no error filter)
3. `aggregatePipelineEvents` — error count for **baseline** window (`@ci.status:error` filter)
4. `aggregatePipelineEvents` — total count for **baseline** window (no error filter)

Error query body (calls 1 and 3):
```json
{
  "compute": [
    { "aggregation": "count", "type": "total" },
    { "aggregation": "avg", "metric": "@duration", "type": "total" }
  ],
  "filter": { "query": "<query> @ci.status:error", "from": "<window_start>", "to": "<window_end>" },
  "group_by": [{ "facet": "@ci.pipeline.name", "limit": 20 }]
}
```

Total query body (calls 2 and 4): same structure but **without** `@ci.status:error` in filter query.

**Time window computation** (requires ISO timestamp calculation, not relative strings):
```typescript
const now = new Date();
const recentMs = parseDurationToMs(recent_window);   // "24h" → 86400000
const baselineMs = parseDurationToMs(baseline_window); // "7d" → 604800000

// Recent window: [now - recentMs, now]
const recentFrom = new Date(now.getTime() - recentMs).toISOString();
const recentTo = now.toISOString();

// Baseline window: [now - recentMs - baselineMs, now - recentMs]
// Non-overlapping with recent window
const baselineFrom = new Date(now.getTime() - recentMs - baselineMs).toISOString();
const baselineTo = recentFrom;
```
Note: Cannot use Datadog relative strings (e.g., "now-8d") because arbitrary duration
combinations (e.g., recent="12h" + baseline="7d") produce invalid expressions ("now-7d12h").
ISO 8601 timestamps are always valid in the API's `from`/`to` filter params.

`parseDurationToMs` is a new helper (add to T2.3): parses "24h"/"7d"/"30m" → milliseconds.

**CSV columns**: `pipeline_name, recent_failures, baseline_failures, failure_rate_delta, recent_avg_duration, baseline_avg_duration, duration_delta`

**Row computation**:
```
pipeline_name       → bucket.by["@ci.pipeline.name"]
recent_failures     → recent_error_count for this pipeline
baseline_failures   → baseline_error_count (normalized to same window size)
failure_rate_delta  → computeDelta(recent_rate, baseline_rate)
recent_avg_duration → formatDuration(recent_avg_ns)
baseline_avg_duration → formatDuration(baseline_avg_ns)
duration_delta      → computeDelta(recent_avg_ns, baseline_avg_ns)
```

**Baseline normalization**: If baseline is 7d and recent is 24h, normalize baseline counts
to daily average before comparing: `baseline_daily = baseline_count / 7`.

**noDataError**: THROW if both windows return 0 data.
**Hints**: "N pipelines with regressions detected", "Comparing last 24h against previous 7d baseline"

---

#### T3.7 — `ciFlakyTests` (PRO, CSV, Aggregate)

**Question**: "Which tests are flaky and how much time do they waste?"

**API**: `aggregateTestEvents`

**Aggregate request**:
```json
{
  "compute": [
    { "aggregation": "count", "type": "total" },
    { "aggregation": "sum", "metric": "@duration", "type": "total" }
  ],
  "filter": { "query": "<query> @test.is_retry:true", "from": "<from>", "to": "<to>" },
  "group_by": [
    { "facet": "@test.name", "limit": 50 },
    { "facet": "@test.suite", "limit": 50 }
  ]
}
```

Plus a second query WITHOUT `@test.is_retry:true` to get total runs per test for rate calculation.
The second (total) query uses the SAME group_by structure.

**Join logic**: Match retry buckets to total buckets by composite key `(test_name, suite)`.
Only retry query buckets are iterated (tests without retries are not flaky).
For each retry bucket, look up the matching total bucket. If no match found in totals,
use retry_count as total_runs (conservative fallback).

**Note on group_by cross-product**: With two group_by facets at limit 50 each, Datadog may
return up to 2500 buckets. In practice, test_name × suite is mostly 1:1 (a test belongs
to one suite), so actual bucket count ≈ 50. The `getMaxResults` slice (default 10 rows)
keeps output bounded regardless.

**CSV columns**: `test_name, suite, retry_count, total_runs, flaky_rate, time_wasted`

**Row computation**:
```
test_name    → bucket.by["@test.name"]
suite        → bucket.by["@test.suite"]
retry_count  → count from retry query bucket
total_runs   → count from total query bucket (matched by test_name+suite)
flaky_rate   → computeRate(retry_count, total_runs)
time_wasted  → formatDuration(sum_duration from retry query)  // total retry time
```

**Filter**: Only include tests where `total_runs >= min_runs` (schema param, default 5).
**Sort**: By retry_count descending (most flaky first).
**noDataError**: 0 flaky tests is valid (good news).
**Hints**: "N flaky tests detected in period", "Total time wasted on retries: Xh Ym"

---

#### T3.8 — `ciBottleneckAnalysis` (PRO, CSV, Aggregate)

**Question**: "Why is my CI pipeline slow? Which stages take the most time?"

**API**: `aggregatePipelineEvents`

**Aggregate request**:
```json
{
  "compute": [
    { "aggregation": "count", "type": "total" },
    { "aggregation": "avg", "metric": "@duration", "type": "total" },
    { "aggregation": "p95", "metric": "@duration", "type": "total" },
    { "aggregation": "max", "metric": "@duration", "type": "total" }
  ],
  "filter": { "query": "<query> @ci.level:job", "from": "<from>", "to": "<to>" },
  "group_by": [
    { "facet": "@ci.stage.name", "limit": 20, "sort": { "aggregation": "p95", "metric": "@duration", "order": "desc" } }
  ]
}
```

**CSV columns**: `stage_name, run_count, avg_duration, p95_duration, max_duration, time_share`

**Row computation**:
```
stage_name    → bucket.by["@ci.stage.name"]
run_count     → bucket.computes.count
avg_duration  → formatDuration(bucket.computes.avg)
p95_duration  → formatDuration(bucket.computes.p95)
max_duration  → formatDuration(bucket.computes.max)
time_share    → computeRate(bucket.computes.avg * bucket.computes.count, total_time_all_stages)
```

**Sort**: By p95_duration descending (slowest stages first).
**noDataError**: 0 stages valid (pipeline may not have stage-level data).
**Hints**: "N stages analyzed", "Slowest stage: X (p95: Y)", "Top 3 stages account for Z% of total time"

---

#### T3.9 — `ciBranchCompare` (PRO, YAML, Multi-API)

**Question**: "Is this branch worse than main?"

**API calls** (4 sequential):
1. `aggregatePipelineEvents` for target branch (filter: `@git.branch:<branch>`)
2. `aggregatePipelineEvents` for baseline branch (filter: `@git.branch:<baseline_branch>`)
3. `aggregateTestEvents` for target branch
4. `aggregateTestEvents` for baseline branch

Each aggregate:
```json
{
  "compute": [
    { "aggregation": "count", "type": "total" },
    { "aggregation": "avg", "metric": "@duration", "type": "total" }
  ],
  "filter": { "query": "@git.branch:<branch>", "from": "<from>", "to": "<to>" },
  "group_by": [{ "facet": "@ci.status", "limit": 10 }]
}
```

**YAML output keys**:
```yaml
time_range:
  from: "..."
  to: "..."
target_branch: "feature/auth"
baseline_branch: "main"
pipelines:
  target:
    total_runs: 25
    success_rate: "88.0%"
    avg_duration: "5m 12s"
  baseline:
    total_runs: 150
    success_rate: "95.3%"
    avg_duration: "4m 45s"
  delta:
    success_rate: "-7.3%"
    avg_duration: "+9.5%"
tests:
  target:
    total_runs: 500
    pass_rate: "94.0%"
    avg_duration: "1.5s"
  baseline:
    total_runs: 3000
    pass_rate: "98.2%"
    avg_duration: "1.3s"
  delta:
    pass_rate: "-4.2%"
    avg_duration: "+15.4%"
```

**noDataError**: If target branch has 0 data → throw. Baseline with 0 data → include with "no data" markers.
**Hints**: "Branch 'feature/auth' vs 'main'", "Pipeline success rate delta: -7.3%", "Test pass rate delta: -4.2%"

---

#### T3.10 — `ciTestSuiteHealth` (PRO, CSV, 2x POST Aggregate)

**Question**: "Which test suite is unhealthy?"

**API**: `aggregateTestEvents` (2 calls)

**Query 1 — per-suite stats** (single group_by for accurate p95):
```json
{
  "compute": [
    { "aggregation": "count", "type": "total" },
    { "aggregation": "avg", "metric": "@duration", "type": "total" },
    { "aggregation": "p95", "metric": "@duration", "type": "total" }
  ],
  "filter": { "query": "<query>", "from": "<from>", "to": "<to>" },
  "group_by": [{ "facet": "@test.suite", "limit": 30 }]
}
```

**Query 2 — per-suite status breakdown** (double group_by for pass/fail/skip counts):
```json
{
  "compute": [
    { "aggregation": "count", "type": "total" }
  ],
  "filter": { "query": "<query>", "from": "<from>", "to": "<to>" },
  "group_by": [
    { "facet": "@test.suite", "limit": 30 },
    { "facet": "@test.status", "limit": 10 }
  ]
}
```

**Why 2 queries**: p95 percentiles cannot be mathematically combined across sub-groups.
Query 1 gives accurate per-suite p95/avg. Query 2 gives the pass/fail/skip breakdown.
Join on `@test.suite`.

**Expected response shape for Query 2** (double group_by produces flat buckets):
```json
{ "data": { "buckets": [
  { "by": { "@test.suite": "suite-A", "@test.status": "pass" }, "computes": { "c0": 100 } },
  { "by": { "@test.suite": "suite-A", "@test.status": "fail" }, "computes": { "c0": 5 } },
  { "by": { "@test.suite": "suite-B", "@test.status": "pass" }, "computes": { "c0": 200 } }
] } }
```

**Post-processing**: Join Query 1 (stats per suite) with Query 2 (status counts per suite).
For each suite: take total_runs/avg/p95 from Q1, pass/fail/skip counts from Q2.

**CSV columns**: `suite, total_runs, passed, failed, skipped, pass_rate, avg_duration, p95_duration`

**Row computation**:
```
suite        → bucket.by["@test.suite"] (from Q1)
total_runs   → Q1.count for this suite
passed       → Q2 count where suite matches and status = "pass"
failed       → Q2 count where suite matches and status = "fail"
skipped      → Q2 count where suite matches and status = "skip"
pass_rate    → computeRate(passed, total_runs)
avg_duration → formatDuration(Q1.avg for this suite)
p95_duration → formatDuration(Q1.p95 for this suite)
```

**Sort**: By pass_rate ascending (unhealthiest suites first).
**noDataError**: 0 suites valid.
**Hints**: "N test suites analyzed", "Unhealthiest suite: X (pass rate: Y%)"

---

#### T3.11 — `ciDeploymentReadiness` (PRO, YAML, Multi-API)

**Question**: "Can I deploy this branch?"

**The decision tool** — returns a readiness assessment with blocking issues.

**API calls** (sequential):
1. `aggregatePipelineEvents` — pipeline stats for the branch
2. `aggregateTestEvents` — test stats for the branch
3. `aggregateTestEvents` — flaky test count (with `@test.is_retry:true`)

All filtered by `@git.branch:<branch>`.

**Status scoring logic** (deterministic, no causal language):
```
issues = []
if pipeline_failure_count > 0:
  issues.push("N pipeline failures")
if test_failure_count > 0:
  issues.push("N test failures")
if flaky_count > 0:
  issues.push("N flaky tests detected")

deployment_status = issues.length === 0 ? "clear" : "blocked"
```

`deployment_status` is a mathematical threshold result (all counts at zero), not a recommendation.
It does not account for business context. The label "blocked" means non-zero failure counts exist,
not "you should not deploy."

**YAML output keys**:
```yaml
branch: "feature/auth"
time_range:
  from: "..."
  to: "..."
deployment_status: "blocked"
issues:
  - "3 pipeline failures"
  - "12 test failures"
  - "2 flaky tests detected"
pipelines:
  total_runs: 25
  success_rate: "88.0%"
  avg_duration: "5m 12s"
  failure_count: 3
tests:
  total_runs: 500
  pass_rate: "97.6%"
  failure_count: 12
  flaky_count: 2
```

**noDataError**: If 0 pipeline runs for branch → throw.
**Hints**: "Status: blocked", "3 issues detected", "Pipeline success rate: 88.0%"

**INV-S008 compliance**: `deployment_status` is a computed threshold label, NOT a recommendation.
`issues` are factual counts. No "you should" or "we recommend".

---

#### T3.12 — `ciPipelineTrends` (PRO, YAML, Timeseries aggregate)

**Question**: "Is my CI getting better or worse over time?"

**API**: `aggregatePipelineEvents`

**Aggregate request**:
```json
{
  "compute": [
    { "aggregation": "count", "type": "timeseries", "interval": "<interval>" },
    { "aggregation": "avg", "metric": "@duration", "type": "timeseries", "interval": "<interval>" }
  ],
  "filter": { "query": "<query>", "from": "<from>", "to": "<to>" }
}
```

Plus a second query with `@ci.status:error` to get failure timeseries.

**Timeseries response shape**: Each timeseries aggregate returns:
```json
{ "data": { "buckets": [
  { "computes": { "c0": [150, 160, 155, ...], "c1": [300000000, 280000000, ...] } }
] } }
```
Unlike `total` aggregates, `timeseries` computes return arrays of values (one per interval bucket).
The bucket has no `by` key (no group_by used). Each array position corresponds to one interval period.
The API does NOT return timestamps per bucket — compute them from `from + i * interval`.

**Post-processing**: Compute direction (improving/degrading/stable) by comparing
last 20% of datapoints against first 20%. Direction is purely mathematical.
**Minimum datapoint threshold**: Require >= 3 datapoints to compute direction.
If fewer than 3, set direction to "insufficient_data" (not enough data for trend).

```
if datapoints.length < 3:
  direction = "insufficient_data"
else:
  first_segment_avg = avg(first 20% of values, min 1 point)
  last_segment_avg = avg(last 20% of values, min 1 point)
  delta_pct = (last - first) / first * 100
  if delta_pct > 5: "degrading" (for failure rate) / "improving" (for throughput)
  if delta_pct < -5: "improving" (for failure rate) / "degrading" (for throughput)
  else: "stable"
```

**YAML output keys**:
```yaml
time_range:
  from: "..."
  to: "..."
  interval: "1d"
  datapoints: 7
direction:
  throughput: "stable"
  failure_rate: "degrading"
  avg_duration: "improving"
datapoints:
  - date: "2024-01-01"
    total_runs: 20
    failure_count: 1
    failure_rate: "5.0%"
    avg_duration: "5m 12s"
  - date: "2024-01-02"
    total_runs: 22
    failure_count: 3
    failure_rate: "13.6%"
    avg_duration: "4m 55s"
  # ...
```

**noDataError**: THROW if 0 datapoints.
**Hints**: "N datapoints over period", "Throughput direction: stable", "Failure rate direction: degrading"

---

### Handler Export Names

| Tool Name | File | Export |
|-----------|------|--------|
| `ci_pipeline_list` | `ciPipelineList.ts` | `ciPipelineListHandler` |
| `ci_pipeline_detail` | `ciPipelineDetail.ts` | `ciPipelineDetailHandler` |
| `ci_test_list` | `ciTestList.ts` | `ciTestListHandler` |
| `ci_test_detail` | `ciTestDetail.ts` | `ciTestDetailHandler` |
| `ci_health` | `ciHealth.ts` | `ciHealthHandler` |
| `ci_regression_detect` | `ciRegressionDetect.ts` | `ciRegressionDetectHandler` |
| `ci_flaky_tests` | `ciFlakyTests.ts` | `ciFlakyTestsHandler` |
| `ci_bottleneck_analysis` | `ciBottleneckAnalysis.ts` | `ciBottleneckAnalysisHandler` |
| `ci_branch_compare` | `ciBranchCompare.ts` | `ciBranchCompareHandler` |
| `ci_test_suite_health` | `ciTestSuiteHealth.ts` | `ciTestSuiteHealthHandler` |
| `ci_deployment_readiness` | `ciDeploymentReadiness.ts` | `ciDeploymentReadinessHandler` |
| `ci_pipeline_trends` | `ciPipelineTrends.ts` | `ciPipelineTrendsHandler` |

### Execution order

All handlers can be built after T2.* completes.
Batching for prioritization:

**Batch A** (3 FREE tools — aha moment):
- T3.1: `ciPipelineList.ts` (simplest, validates GET pattern)
- T3.2: `ciTestList.ts` (same pattern)
- T3.3: `ciHealth.ts` (first multi-API tool, validates aggregate parsing)

**Batch B** (4 PRO tools — core analytics):
- T3.4: `ciPipelineDetail.ts`
- T3.5: `ciTestDetail.ts`
- T3.6: `ciRegressionDetect.ts` (dual time-window, most complex)
- T3.7: `ciFlakyTests.ts`

**Batch C** (5 PRO tools — moat):
- T3.8: `ciBottleneckAnalysis.ts`
- T3.9: `ciBranchCompare.ts` (4 API calls)
- T3.10: `ciTestSuiteHealth.ts` (nested group_by post-processing)
- T3.11: `ciDeploymentReadiness.ts` (3 API calls + readiness logic)
- T3.12: `ciPipelineTrends.ts` (timeseries + direction computation)

**GATE G3**: All 12 handlers compile. `tsc --noEmit` passes.

---

## PHASE 4: Server + Registration

### T4.1 — server.ts

**File**: `packages/ci/src/server.ts`

Clone dashboards server.ts exactly. Changes:
- Server name: `"hugr-datadog-ci"`
- Import 12 handler functions
- Register 3 FREE + 9 PRO tools

**GATE G4**: Server compiles. 12 tools registered.

---

## PHASE 5: Tests

### T5.1 — testHelpers.ts

**File**: `packages/ci/test/tools/testHelpers.ts`

Mock all 4 DatadogClient CI methods with correct default response shapes:
```typescript
listPipelineEvents: vi.fn().mockResolvedValue({ data: [], links: {}, meta: {} }),
aggregatePipelineEvents: vi.fn().mockResolvedValue({ data: { buckets: [] } }),
listTestEvents: vi.fn().mockResolvedValue({ data: [], links: {}, meta: {} }),
aggregateTestEvents: vi.fn().mockResolvedValue({ data: { buckets: [] } }),
```

### T5.2 — 12 test files

**Test classification by handler pattern:**

**GET list tools** (ci_pipeline_list, ci_test_list): 4 tests each
- [x] Happy path: returns CSV with correct headers, data, status breakdown hint, API call assertion
- [x] noDataError: throws on empty results
- [x] Truncation: 15+ events → "Showing 10 of 15..."
- [x] Cursor pagination: next cursor returned in pagination info

**GET filtered detail tools** (ci_pipeline_detail, ci_test_detail): 3 tests each
- [x] Happy path: returns YAML with expected fields
- [x] noDataError: throws when event not found
- [x] Specific hints (status, duration)

**Single aggregate tool** (ci_bottleneck_analysis): 4 tests
- [x] Happy path: returns CSV with computed data, API call body assertion, rate/percentage verified
- [x] Empty buckets: 0 items valid, hint says "0 found"
- [x] Truncation: many buckets → sliced
- [x] Specific hint content verified

**Dual-aggregate tool** (ci_flaky_tests): 4 tests
- [x] Happy path: returns CSV with joined data from 2 queries (retry + total), both API calls verified
- [x] Empty buckets: 0 flaky tests valid (good news), hint says "0 flaky tests"
- [x] Truncation: many tests → sliced
- [x] Join fallback: retry bucket with no matching total bucket → uses retry_count as total_runs

**Dual-aggregate tool** (ci_test_suite_health): 5 tests
- [x] Happy path: returns CSV with joined data from 2 queries, pass_rate and p95 correct
- [x] Empty buckets: 0 suites valid, hint says "0 suites"
- [x] Join logic: suite in Q1 but not Q2 → zeros for pass/fail/skip
- [x] Truncation: many suites → sliced
- [x] Both API calls use correct body structure

**Multi-API composite tools** (ci_health, ci_branch_compare, ci_deployment_readiness): 6 tests each
- [x] Happy path: returns YAML with combined data from multiple APIs
- [x] noDataError: throws when primary data source empty
- [x] Derived metrics correct (success rate, delta, readiness)
- [x] All API methods called with correct params
- [x] Specific hints verified
- [x] Partial failure: second API returns empty → first API data still present, missing section has defaults

**Dual time-window tool** (ci_regression_detect): 5 tests
- [x] Happy path: returns CSV with deltas
- [x] Both windows called with non-overlapping time ranges
- [x] Delta computation correct (positive = regression)
- [x] Baseline normalization correct
- [x] Empty baseline: handles gracefully

**Timeseries tool** (ci_pipeline_trends): 5 tests
- [x] Happy path: returns YAML with datapoints
- [x] Direction computation correct (improving/degrading/stable)
- [x] Direction returns "insufficient_data" when < 3 datapoints
- [x] noDataError: throws when 0 datapoints
- [x] Interval parameter passed correctly

### Test count estimate

| File | Tests |
|------|-------|
| ciPipelineList.test.ts | 4 |
| ciTestList.test.ts | 4 |
| ciHealth.test.ts | 6 |
| ciPipelineDetail.test.ts | 3 |
| ciTestDetail.test.ts | 3 |
| ciRegressionDetect.test.ts | 5 |
| ciFlakyTests.test.ts | 4 |
| ciBottleneckAnalysis.test.ts | 4 |
| ciBranchCompare.test.ts | 6 |
| ciTestSuiteHealth.test.ts | 5 |
| ciDeploymentReadiness.test.ts | 6 |
| ciPipelineTrends.test.ts | 5 |
| helpers.test.ts | 8 |
| **Total** | **~63** |

**NOTE**: `helpers.test.ts` is NEW for this package — tests formatDuration, computeRate,
computeDelta, buildTimeRange, parseDurationToMs, parseBuckets. These helpers have non-trivial logic that must be unit tested.

**GATE G5**: All tests pass. `npx vitest run` in packages/ci → ~63 tests, 0 failures.

---

## PHASE 6: QA Audit (8 cycles)

### QA Checklist (applied each cycle)

**C1 — Handler Pattern Consistency**
- [ ] GET list handlers: standard CSV pattern with getMaxResults + slice + enforceTokenBudget
- [ ] Aggregate handlers: buildAggregate → parseBuckets → rows → CSV
- [ ] Multi-API handlers: sequential calls, combine into YAML, compute derived metrics
- [ ] Every handler: `params.detail as DetailLevel` (no double-default)
- [ ] Content assembly: `const header + const hintsSection + const fullContent`
- [ ] Every handler returns `{ content, hints, pagination }`

**C2 — noDataError Policy**
- [ ] THROW: ci_pipeline_list, ci_test_list, ci_pipeline_detail, ci_test_detail, ci_health (both empty), ci_regression_detect (both empty), ci_pipeline_trends, ci_deployment_readiness (0 pipeline runs)
- [ ] 0 valid: ci_flaky_tests, ci_bottleneck_analysis, ci_test_suite_health
- [ ] ci_branch_compare: THROW if target branch empty, baseline empty OK

**C3 — NaN Safety**
- [ ] computeRate: division by zero guard → "0.0%"
- [ ] computeDelta: zero baseline guard → "N/A"
- [ ] Aggregate computes: missing values default to 0
- [ ] Duration formatting: NaN/undefined → "0ms"

**C4 — INV-S008 (No causal language)**
- [ ] No conclusion words in hints, descriptions, or deployment status labels
- [ ] `deployment_status: "clear"/"blocked"` — factual threshold, not recommendation
- [ ] `issues` — factual counts, not "you should fix"
- [ ] `direction: "improving"/"degrading"/"stable"/"insufficient_data"` — mathematical, not predictive

**C5 — INV-S001 (Read-only)**
- [ ] POST for aggregate/search is READ — does not mutate CI data
- [ ] No `createCIAppPipelineEvent` or any write endpoint used
- [ ] Grep: 0 matches for `POST.*pipeline$` (the create endpoint path)

**C6 — Schema Consistency**
- [ ] 12 schemas in schemas/index.ts
- [ ] 12 entries in TOOL_SCHEMAS
- [ ] 12 exported param types
- [ ] Names match server.ts registrations

**C7 — Test Coverage**
- [ ] Every handler >= 3 tests
- [ ] Every aggregate handler has bucket parsing test
- [ ] Every multi-API handler has combined result test
- [ ] Every rate/delta computation verified
- [ ] helpers.test.ts covers formatDuration, computeRate, computeDelta, buildTimeRange, parseDurationToMs, parseBuckets

**C8 — Description Quality**
- [ ] 12 descriptions, each >= 400 chars
- [ ] No INV-S008 violations
- [ ] Tier labels present (FREE/PRO)
- [ ] Multi-API tools mention data sources combined
- [ ] SAFETY_ANNOTATIONS exported

**C9 — Server Registration**
- [ ] 12 tools registered (3 FREE + 9 PRO)
- [ ] Tool names match TOOL_SCHEMAS keys
- [ ] `annotations: SAFETY_ANNOTATIONS`

**C10 — Operator Precedence**
- [ ] No unparenthesized `??` mixed with `||`

**C11 — Import Consistency**
- [ ] All imports resolve
- [ ] Type imports use `import type`
- [ ] `.js` extensions on all local imports

**C12 — Hint Wording Consistency**
- [ ] Truncation: "Showing X of Y [noun]"
- [ ] Non-truncated search: "Found X [noun]"
- [ ] Non-truncated listing: "X [noun] [qualifier]"
- [ ] Multi-API: factual summary of combined results

**C13 — Edge Cases (deep)**
- [ ] Aggregate buckets with missing computes → default to 0
- [ ] Empty group_by → buckets still valid
- [ ] Nested attributes: `event.attributes.attributes["@field"]` — double nesting guarded
- [ ] Cursor pagination: null/undefined cursor handled
- [ ] Duration 0 → "0ms" (not empty string)
- [ ] Rate with 0 denominator → "0.0%" (not NaN%)
- [ ] Delta with 0 baseline → "N/A" (not Infinity%)

**C14 — Code Quality**
- [ ] No TODO/FIXME/HACK comments
- [ ] No console.log/console.error
- [ ] No hardcoded secrets
- [ ] No `any` types
- [ ] No `@ts-ignore`

**C15 — Aggregate Body Correctness**
- [ ] All aggregate requests have correct `compute` field names (count, avg, p95, etc.)
- [ ] All `type` values are "total" or "timeseries" (never omitted)
- [ ] All `metric` values use Datadog attribute format ("@duration", not "duration")
- [ ] All `group_by` facets use Datadog attribute format ("@ci.status", "@test.name")
- [ ] Time filters use correct format ("now-1h", "now-7d", ISO 8601)
- [ ] Non-overlapping time windows in regression_detect verified

---

## Dependency Graph

```
T0.1 (types) + T0.2 (constants + FREE_TOOLS) — ATOMIC edit
  → T0.3 (client methods — 2 GET + 2 POST)
    → T0.4 (verify ALL existing tests)
      → T1.* (scaffold — all parallel)
        → T2.* (schemas, descriptions, helpers — all parallel)
          → T3.* (12 handlers — batched A→B→C for prioritization)
            → T4.1 (server.ts)
              → T5.1 (testHelpers)
                → T5.2 (12 test files + helpers.test.ts)
                  → QA cycles 1-8
```

**Critical path**: T0 → T1 → T2 → T3.3 (ciHealth, first multi-API) → T3.6 (regression, most complex) → T4 → T5 → QA

---

## Risk Register

| # | Risk | Impact | Mitigation |
|---|------|--------|------------|
| R1 | Shared type change breaks existing packages | HIGH | Run ALL package tests after T0.4 |
| R2 | CI Visibility API attribute paths differ from documentation | HIGH | Use `??` fallbacks on every attribute. Test with mock data that matches real API shapes. Document known attribute paths in handler comments. |
| R3 | Aggregate response bucket structure unknown | HIGH | parseBuckets helper with defensive extraction. Test with empty/partial/full bucket mocks. |
| R4 | Dual time-window normalization incorrect | MED | Unit test baseline normalization explicitly (7d→daily, 30d→daily). Edge case: baseline window has 0 data. |
| R5 | Multi-API tools exceed 30s timeout | MED | ci_deployment_readiness (3 calls), ci_branch_compare (4 calls), ci_regression_detect (4 calls) are the heaviest. Each aggregate is ~2-3s. Max 4 calls = ~12s. Well within 30s budget. Monitor in tests with timeout assertions. |
| R6 | `@test.is_retry:true` may not be available in all CI providers | MED | Flaky detection falls back to 0 results (valid state). Document limitation in description. |
| R7 | ~~Resolved~~ — test_suite_health uses 2 queries (stats + breakdown) to avoid p95 combination issue | — | Now uses 2x POST by design. No fallback needed. |
| R8 | Direction computation in trends sensitive to outliers | LOW | Use segment averaging (20% of datapoints) not single-point comparison. Threshold at ±5% to avoid noise. |
| R9 | `event.attributes.attributes["@field"]` double nesting | MED | CI v2 API wraps event attributes inside `attributes.attributes`. All handlers must handle this double nesting with `??` fallbacks. |
| R10 | PaginationInfo `cursor` field type mismatch | LOW | Datadog returns cursor in `meta.page.after` (raw cursor string) and `links.next` (full URL). **Canonical extraction**: Use `meta.page.after` as the cursor value (simpler, no URL parsing). If `meta.page.after` is absent, fall back to extracting `page[cursor]` query param from `links.next`. |

---

## Verification (end-to-end)

1. `tsc --noEmit` in packages/ci → compiles
2. `npx vitest run` in packages/ci → all ~63 tests pass
3. Run ALL existing package tests → 0 regressions (shared, core, apm, logs, monitors, dashboards)
4. `grep -rn 'createCIAppPipelineEvent\|\/v2\/ci\/pipeline"' packages/ci/src/tools/` → 0 matches (INV-S001 — no write endpoint)
5. All 12 descriptions >= 400 chars (G7)
6. No CONCLUSION_FILTER_WORDS in hints, descriptions, or computed labels (INV-S008)
7. computeRate(0, 0) → "0.0%" (not NaN or error)
8. computeDelta(100, 0) → "N/A" (not Infinity or error)
9. formatDuration(0) → "0ms", formatDuration(90000000000) → "1m 30s"
10. 8 QA cycles complete with 0 outstanding findings
