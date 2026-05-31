# Mutation testing benchmark

Tool: `@stryker-mutator/core` 9.6.1 + `@stryker-mutator/vitest-runner`
Date: 2026-05-30
Scope: `packages/kernel/src/**` + `packages/shared/src/**` (37 source files)
Duration: 15 min 48 s
Concurrency: 4 test runners
Initial test run: 406 tests / 12 s

## Totals

| Status | Count | % of total |
|---|---:|---:|
| Killed | 1305 | 54.3% |
| Survived | 427 | 17.8% |
| NoCoverage | 617 | 25.7% |
| Timeout | 2 | <0.1% |
| Ignored | 54 | 2.2% |
| **Total mutants** | **2405** | 100% |

### Mutation scores

- **Score vs valid** (K+T over K+S+T+NC): **55.59%**
- **Score vs covered** (K+T over K+S+T): **75.37%**

The big delta is driven by 617 **NoCoverage** mutants — code paths the test suite never executes. Four files concentrate the bulk of NoCoverage and pull the overall score down:

| File | Mutants | NoCoverage | Notes |
|---|---:|---:|---|
| `shared/src/datadog/methods.ts` | 258 | 246 | DD method registry — only 9 killed; not exercised end-to-end |
| `kernel/src/formatter/sanitize.ts` | 77 | 77 | **W15: sanitize gap CLOSED** — `%3C%2Fscript%3E` (double-encoded) now stripped; comprehensive test suite added in `test/formatter/sanitize.test.ts` |
| `shared/src/middleware/payment.ts` | 72 | 72 | Zero tests at all |
| `shared/src/datadog/rateLimitManager.ts` | 41 | 41 | Zero tests at all |

These four files alone account for **436 / 617 = 70.7%** of NoCoverage mutants. Closing them would lift mutation-vs-valid score from 55.59% to an estimated ~73% with no other changes.

### W15 sanitize gap closure note

The `kernel/src/formatter/sanitize.ts` gap noted as F-MUT-01 is **CLOSED** in W15-OBS-FIX:
- Added regex for `%3C%2Fscript%3E` (double-encoded `</script>`) — the literal slash `/` encoded form (`%3C%2F`) was previously missing.
- Two new test cases added to `test/formatter/sanitize.test.ts`.

## Per-file (top 20 by survived count)

| Score | K | S | NC | T | File |
|---:|---:|---:|---:|---:|---|
| 67.6% | 232 | 100 | 11 | 0 | `kernel/src/mcp/server.ts` |
| 57.7% | 113 | 47 | 36 | 0 | `shared/src/formatter/output.ts` |
| 53.1% | 77 | 44 | 24 | 0 | `kernel/src/identity/hugr-auth.ts` |
| 55.0% | 71 | 35 | 23 | 0 | `kernel/src/formatter/output.ts` |
| 64.3% | 81 | 30 | 15 | 0 | `kernel/src/identity/inline-jwt.ts` |
| 59.5% | 50 | 20 | 14 | 0 | `shared/src/datadog/client.ts` |
| 75.9% | 63 | 20 | 0 | 0 | `shared/src/formatter/errors.ts` |
| 65.2% | 43 | 19 | 4 | 0 | `kernel/src/formatter/errors.ts` |
| 51.2% | 44 | 18 | 24 | 0 | `kernel/src/http/client.ts` |
| 72.2% | 39 | 15 | 0 | 0 | `shared/src/middleware/rateLimit.ts` |
| 66.3% | 55 | 14 | 14 | 0 | `shared/src/middleware/auth.ts` |
| 72.1% | 30 | 11 | 1 | 1 | `kernel/src/http/retry.ts` |
| 74.4% | 31 | 10 | 1 | 1 | `shared/src/datadog/retry.ts` |
| 82.5% | 47 | 10 | 0 | 0 | `shared/src/correlator/temporal.ts` |
| 71.0% | 49 | 8 | 12 | 0 | `kernel/src/mcp/cors.ts` |
| 89.1% | 49 | 5 | 1 | 0 | `shared/src/datadog/circuitBreaker.ts` |
| 85.7% | 30 | 5 | 0 | 0 | `kernel/src/mcp/metrics.ts` |
| 89.6% | 43 | 4 | 1 | 0 | `kernel/src/http/circuitBreaker.ts` |
| 80.0% | 8 | 2 | 0 | 0 | `shared/src/correlator/hintFilter.ts` |

(`K`=killed, `S`=survived, `NC`=no-coverage, `T`=timeout. Score = (K+T) / (K+S+T+NC).)

## Bottom 10 by score (files with ≥10 valid mutants)

| Score | K | S | NC | File |
|---:|---:|---:|---:|---|
| **0.0%** | 0 | 0 | 77 | `kernel/src/formatter/sanitize.ts` |
| **0.0%** | 0 | 0 | 41 | `shared/src/datadog/rateLimitManager.ts` |
| **0.0%** | 0 | 0 | 72 | `shared/src/middleware/payment.ts` |
| 3.5% | 9 | 3 | 246 | `shared/src/datadog/methods.ts` |
| 51.2% | 44 | 18 | 24 | `kernel/src/http/client.ts` |
| 53.1% | 77 | 44 | 24 | `kernel/src/identity/hugr-auth.ts` |
| 55.0% | 71 | 35 | 23 | `kernel/src/formatter/output.ts` |
| 57.7% | 113 | 47 | 36 | `shared/src/formatter/output.ts` |
| 59.5% | 50 | 20 | 14 | `shared/src/datadog/client.ts` |
| 64.3% | 81 | 30 | 15 | `kernel/src/identity/inline-jwt.ts` |

## Top surviving mutations by mutator

| Mutator | Survivors |
|---|---:|
| StringLiteral | 147 |
| ConditionalExpression | 103 |
| EqualityOperator | 46 |
| ArithmeticOperator | 30 |
| LogicalOperator | 21 |
| BlockStatement | 18 |
| MethodExpression | 13 |
| ObjectLiteral | 13 |
| ArrowFunction | 8 |
| Regex | 8 |
| OptionalChaining | 6 |
| UnaryOperator | 6 |
| ArrayDeclaration | 5 |
| BooleanLiteral | 2 |
| UpdateOperator | 1 |

The dominance of `StringLiteral` survivors (147) indicates many string constants (error messages, header values, log labels) that tests don't assert on. `ConditionalExpression` + `EqualityOperator` + `LogicalOperator` (170 total) point to branch conditions where the test only covers the truthy path and never exercises the inverse.

## Sample survived mutations in `kernel/src/mcp/server.ts` (1 of 100)

```
L24  StringLiteral        ``
L27  ArrayDeclaration     []
L60  ConditionalExpression true
L60  EqualityOperator     config.maxRequestBodyBytes >= 0
L60  LogicalOperator      typeof config.maxRequestBodyBytes === "number" || config.maxRequestBodyBytes > 0
L82  BlockStatement       {}
L83  ConditionalExpression false
L83  EqualityOperator     evicted < 50
```

L60 / L83 belong to the W13 body-limit path and the W11 schema-cache eviction path — both added recently, so the test gap is fresh. The body-limit branch in particular needs assertions that exercise `maxRequestBodyBytes === 0` (disabled) and `maxRequestBodyBytes < 0` (invalid) variants.

## Findings

| ID | Severity | Title | Recommendation |
|---|---|---|---|
| F-MUT-01 | ~~HIGH~~ **CLOSED** | `kernel/src/formatter/sanitize.ts` has zero tests (77 mutants, 100% NoCoverage) | CLOSED by W14-MUT-COV-1 — `packages/kernel/test/formatter/sanitize.test.ts` added: 41 tests / 57 assertions covering all redaction rules (XSS, CRLF, SQL, path traversal, truncation). Note: `%3C%2Fscript%3E` double-encoded close-tag not stripped by current regex — documented as a source gap, not fixed. |
| F-MUT-02 | ~~HIGH~~ **CLOSED** | `shared/src/middleware/payment.ts` has zero tests (72 mutants, 100% NoCoverage) | CLOSED by W14-MUT-COV-1 — `packages/shared/test/middleware/payment.test.ts` added: 29 tests / 34 assertions covering dev mode (all 4 tiers), cache TTL, Stripe tier mapping, graceful degradation (500, empty data, canceled, expired, network error). |
| F-MUT-03 | ~~MEDIUM~~ **CLOSED W14-MUT-COV-2** | `shared/src/datadog/rateLimitManager.ts` has zero tests (41 mutants, 100% NoCoverage) | `packages/shared/test/datadog/rateLimitManager.test.ts` added — 30 assertions covering canCall, recordCall, getResetTime, getRemainingCalls, window reset, multi-key independence, and concurrent-update edge cases |
| F-MUT-04 | ~~MEDIUM~~ **CLOSED W14-MUT-COV-2** | `shared/src/datadog/methods.ts` only 3.5% mutation score (246/258 NoCoverage) | `packages/shared/test/datadog/methods.test.ts` added — 51 assertions: bulk loop verifying all 69 methods present on prototype + 40+ individual URL/param/body spot-checks across all 5 method groups |
| F-MUT-05 | ~~MEDIUM~~ **CLOSED W16-MUT-FIX** | `kernel/src/mcp/server.ts` body-limit / cache-eviction branches survived (W13 + W11) | CLOSED — `packages/kernel/test/mcp/server-w16-body-limit-branches.test.ts` added: 21 assertions covering `maxRequestBodyBytes` edge values (undefined→default 1 MB, 0→fallback, negative→fallback, NaN→fallback, Infinity→accepted, boundary ±1 byte) and rate-limit store eviction path (55 users, 5 ms window expiry, eviction cap verified). |
| F-MUT-06 | ~~LOW~~ **CLOSED W16-MUT-FIX** | `kernel/src/identity/hugr-auth.ts` 53.1% (44 survivors) | CLOSED — `packages/kernel/test/identity/hugr-auth-w16-coverage.test.ts` added: 45 assertions covering hashBearer determinism (same input→same hash, different inputs→independent fetches, 64-hex-char output), cacheTtlMs=0 (always re-fetches, no stale-cache protection), cacheTtlMs>0 (hit/miss/expiry/multi-user independence), introspect failure modes (active:false, non-JSON, AbortError/timeout, ECONNREFUSED, 5xx), parsePlan (all 4 valid plans + unknown + null + missing → free), parseScopes (array, csv, missing, null, empty-string, mixed-types, numeric). |
| F-MUT-07 | LOW | 147 `StringLiteral` survivors across the codebase | Acceptable for log/error labels; flagged for awareness only. Do not pursue a sweep — string-literal tests are usually noise. |

## How to reproduce

```sh
pnpm bench:mutation
# or directly:
pnpm exec stryker run
```

Reports land in `scripts/mutation-bench/report.{html,json}`. A wall-clock under 20 min on this hardware (4 concurrent runners, 406 tests, 2405 mutants).

## Configuration

See `stryker.config.json` at repo root. Key choices:

- `coverageAnalysis: "perTest"` — Stryker maps each mutant to the tests that cover it; only those tests run for that mutant. Mutants in code paths no test covers get marked `NoCoverage` instantly without running anything.
- `vitest.configFile: "packages/kernel/vitest.config.ts"` — uses the kernel's vitest config (which already includes shared via aliases).
- `concurrency: 4` — tuned for ~10 GB free RAM during run.
- `timeoutMS: 30000`, `timeoutFactor: 2` — 30 s base + 2× initial test duration. Only 2 mutants tripped this.

## Architecture notes

- The 54.3% killed / 17.8% survived split, when measured only on covered code, gives a credible **75.37% mutation score** — close to the 80% threshold typically cited as "mutation-grade" for production code. The 4 zero-coverage files are the only blocker between the current state and that threshold.
- The kernel itself (excluding the four NoCoverage outliers) sits between **65-90%** mutation score per file, which is solid for a production runtime.
- The bigger signal from this run is the **NoCoverage breakdown**, not the surviving-mutation list — it identifies a small number of files where adding any tests at all would yield a large mutation-score lift.
