# Quality Benchmarks — Test Coverage (BENCH-Q3)

Generated 2026-05-30. Updated by W13-TEST-COVERAGE (BENCH-Q3 Q3.2).

This document tracks the test-quality benchmarks for the hugr-datadog-toolkit
packages. The primary quality bar is: every tool handler must have **at least 3
distinct tests** covering at minimum (1) a happy path, (2) an error/upstream-failure
path, and (3) an edge case (empty result, null result field, or missing optional field).

## Q3 Quality Bar Definition

| Bar | Meaning |
|-----|---------|
| Q3.1 | Every handler has ≥1 test (smoke coverage) |
| Q3.2 | Every handler has ≥3 tests (error + edge + happy path) |
| Q3.3 | Every handler has ≥5 tests (full branch coverage per handler) |

## Current Status (post W13)

### Cloudflare package (84 handlers)

| Metric | Pre-W13 | Post-W13 |
|--------|---------|----------|
| Handlers with ≥1 test | 84/84 (100%) | 84/84 (100%) |
| Handlers with ≥3 tests | 0/84 (0%) | 84/84 (100%) |
| Total tests | 84 | 252 |

**Q3.2 status: CLOSED** — all 84 handlers have error path + null-result-field edge
case added on top of the existing happy-path test.

### AWS packages (7 packages, 105 handlers)

| Package | Handlers | Pre-W13 (≥3 tests) | Post-W13 (≥3 tests) |
|---------|----------|--------------------|---------------------|
| aws-networking | 16 | 0/16 (0%) | 16/16 (100%) |
| aws-cache | 6 | 0/6 (0%) | 6/6 (100%) |
| aws-security | 19 | 0/19 (0%) | 19/19 (100%) |
| aws-cost | 11 | 0/11 (0%) | 11/11 (100%) |
| aws-ai | 7 | 0/7 (0%) | 7/7 (100%) |
| aws-audit | 13 | 0/13 (0%) | 13/13 (100%) |
| aws-messaging | 15 | 0/15 (0%) | 15/15 (100%) |
| aws-devops | 18 | 0/18 (0%) | 18/18 (100%) |
| **Total** | **105** | **0/105 (0%)** | **105/105 (100%)** |

**Q3.2 status: CLOSED** for all 7 AWS packages.

## Test Strategy Used (W13)

For Cloudflare (factory pattern on 84 handlers):
- **Error path**: mock `fetch` to return `{ success: false, errors: [...] }` — the
  `CloudflareClient.unwrap()` method throws `ToolExecutionError` on `success: false`.
  Exception: handlers using `Promise.allSettled` degrade gracefully; those tests assert
  degradation messaging instead.
- **Edge case**: mock `fetch` to return `{ success: true, result: null }` — tests that
  the handler either throws a no-data error or returns a graceful empty-state result.

For AWS packages (per-provider mock pattern on 105 handlers):
- **Error path**: `ctx.provider.<service>.send.mockRejectedValueOnce(new Error(...))` —
  tests that the handler propagates the rejection.
- **Edge case**: `ctx.provider.<service>.send.mockResolvedValue({ ... empty arrays ... })` —
  tests graceful degradation or noDataError on empty API responses.

## Outstanding (Q3.3)

Q3.3 (≥5 tests per handler) is not yet tracked. Estimated effort: ~600 additional tests
across the 189-handler corpus. Deferred to a future sprint.

## Findings Closed

| Finding | Status | Resolution |
|---------|--------|------------|
| BENCH-Q3 Q3.2 MEDIUM — 0% handlers with ≥3 tests in 8 packages | **CLOSED** | W13-TEST-COVERAGE added +336 tests, bringing all 189 handlers to ≥3 tests |
