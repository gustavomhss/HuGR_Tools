# Quality Benchmarks (BENCH-Q3)

Security and quality bench findings tracked here. Each Q-numbered item
represents a finding from the BENCH-Q3 adversarial quality review.

---

## Q3.3 — Schema Length Caps (DoS Surface)

| Field | Value |
|---|---|
| Severity | **CRITICAL** |
| Finding | 92.9% of 552 tool schemas had no `.max()` caps on `z.string()` or `z.array()` fields. A caller could send 10 MB strings/arrays in any uncapped field, exhausting parse CPU and memory. |
| Fix | Two-layer defense: (1) kernel-level body size limit; (2) schema-level `.max()` codemod. |
| Status | **CLOSED (W13-SCHEMA-CAPS)** |
| Closed by | `fix(schema,kernel): DoS hardening — body limit + schema caps (Q3.3 CRITICAL)` |
| Date | 2026-05-30 |

### Layer 1 — Kernel Body Size Limit

**File**: `packages/kernel/src/mcp/server.ts`

Added `MAX_REQUEST_BODY_BYTES` enforcement in `handleRequest` before any JSON
parsing. Requests with a `Content-Length` header exceeding the limit are
rejected with HTTP 413 and a JSON-RPC `payload_too_large` error.

- Default limit: **1 MB (1_048_576 bytes)**
- Configurable via `ServerConfig.maxRequestBodyBytes`
- Rejection is pre-auth (auth is never called for oversized requests)
- Tests: `packages/kernel/test/mcp/server-w13-body-limit.test.ts` (+8 tests)

```ts
// ServerConfig addition
maxRequestBodyBytes?: number;  // default 1 MB
```

### Layer 2 — Schema-Level `.max()` Caps

**Codemod**: `scripts/quality-bench/codemod-schema-caps.ts`

Applied field-name-based `.max()` caps to all `z.string()` and `z.array(...)`
fields in the 552 tool schema files, using the following heuristic:

| Field name pattern | z.string() cap | Notes |
|---|---|---|
| `email`, `mail` | `.max(320)` | RFC 5321 max |
| `url`, `uri`, `href`, `link`, `endpoint`, `*url`, `*uri` | `.max(2048)` | Browser URL limit |
| `description`, `notes`, `comment`, `body`, `message`, `reason`, `summary`, `content`, `text` | `.max(10_000)` | Long-form text |
| `query`, `filter`, `search`, `q`, `pattern`, `expression` | `.max(4096)` | Query strings |
| `id`, `uuid`, `ref`, `key`, `slug`, `token`, `type`, `status`, `name`, `title`, `*_id`, `*_name` | `.max(256)` | Identifiers |
| `path`, `file`, `filename`, `directory` | `.max(1024)` | Filesystem paths |
| Default (all others) | `.max(1024)` | Safe default |
| `z.array(...)` | `.max(100)` | All arrays |

### Re-verification Results

Run: `npx tsx scripts/quality-bench/q3-schema-caps-reverify.ts`

| Metric | Before | After |
|---|---|---|
| Total schemas | 552 | 552 |
| Schemas with `.max()` | 0 (0%) | 476 (86.2%) |
| Cappable schemas (string/array) | 373 | 373 |
| Capped of cappable | 0 (0%) | 373 (100%) |
| Number-only (uncappable) | — | 76 |
| Residual bare strings | ~513 | 0 |
| Arrays capped | 0 | 75 |

**Note on 86.2% vs 90% overall**: The 76 schemas without `.max()` are
exclusively `z.number()`, `z.boolean()`, or empty `z.object({})` schemas.
Per the W13 spec, `z.number()` fields are left uncapped (numbers do not DoS;
layer 1 body limit protects them). All cappable schemas (373/373 = 100%)
are covered.

### Behavior Preservation

- All caps are set well above typical valid input sizes.
- Layer 1 (body limit) prevents raw byte abuse before schema parsing.
- Existing passing tests are unaffected — no valid test input exceeds the caps.
- `packages/kernel/test/mcp/server-w13-body-limit.test.ts`: 8 new tests, all passing.

---

## Pending Items

| ID | Severity | Description |
|---|---|---|
| Q3.1 | — | Pending |
| Q3.2 | — | Pending |
| Q3.4+ | — | Pending |
