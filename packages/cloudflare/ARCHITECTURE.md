# @hugr/cloudflare -- Architecture

Technical architecture for the Cloudflare MCP server.

---

## Deployment Architecture: Single Worker with Internal Routing

This package deploys as **one Cloudflare Worker** using a single `wrangler.toml`
that points to `src/index.ts`. There are **no subdomain wrangler configs** and
**no separate per-domain Workers**.

### Why single-Worker?

`src/servers/{dns,security,workers,network,intel,platform}.ts` export named
server objects (e.g., `export const dnsServer = createServer(...)`) — they are
not standalone CF Worker entry points. They are sub-modules consumed by the
unified `src/index.ts` entry point.

`src/index.ts` implements path-based routing over these sub-modules:

| Path | Domain server | Tools |
|------|---------------|-------|
| `/dns` | `dnsServer` | 12 |
| `/security` | `securityServer` | 16 |
| `/workers` | `workersServer` | 14 |
| `/network` | `networkServer` | 14 |
| `/intel` | `intelServer` | 13 |
| `/platform` | `platformServer` | 15 |
| `/` (default) | mega server | 84 |

### How to deploy

```sh
# Deploy the single Worker (all 84 tools, all domain routes)
wrangler deploy
```

There is intentionally no `wrangler-dns.toml`, `wrangler-security.toml`, etc.
If a future requirement demands separate Workers per domain (for independent
billing, isolation, or caching), create thin `src/entry/{domain}.ts` glue files
that re-export each server as a CF Worker default export, and add matching
per-domain `wrangler-{domain}.toml` configs. Until then, a single Worker
deployment is simpler, cheaper, and fully sufficient.

---

## Directory Structure

```
packages/cloudflare/
|
+-- src/
|   +-- index.ts                    # Worker entry point — path-based router to domain servers + mega server
|   +-- manifest.ts                 # All 84 ToolModules + toolByName lookup map
|   +-- server.ts                   # Mega server (all 84 tools, backward-compatible root path)
|   +-- server.test.ts              # Protocol, auth, validation, error tests (13 tests)
|   +-- e2e.test.ts                 # Full MCP flow test with mocked CF API (4 tests)
|   +-- constants.ts                # Budgets, timeouts, pagination, tier system, FREE_TOOLS
|   |
|   +-- adapter/
|   |   +-- client.ts               # CloudflareClient: generic HTTP methods, retry, circuit breaker
|   |   +-- cloudflare-errors.ts    # CF-specific ToolExecutionError helpers (re-exports from @hugr/kernel/formatter)
|   |   +-- cloudflare-output.ts    # formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults
|   |   +-- cloudflare-errors.test.ts
|   |   +-- cloudflare-output.test.ts
|   |
|   +-- servers/                    # Domain sub-servers (path-routed by index.ts)
|   |   +-- dns.ts                  # 12 tools — DNS, zones, SSL, email auth
|   |   +-- security.ts             # 16 tools — WAF, DLP, access, bot
|   |   +-- workers.ts              # 14 tools — Workers, Pages, D1, R2, KV, Queues
|   |   +-- network.ts              # 14 tools — Load balancing, tunnels, BGP, anycast
|   |   +-- intel.ts                # 13 tools — Threat intel, logs, batch enrichment
|   |   +-- platform.ts             # 15 tools — Account, billing, audit, Zaraz, stream
|   |
|   +-- types/
|   |   +-- index.ts                # ToolResult, ToolError, PaginationInfo, DetailLevel
|   |
|   +-- tools/
|       +-- tl_zone_readiness_check/
|       |   +-- handler.ts          # Handler implementation
|       |   +-- handler.test.ts     # Smoke test
|       |   +-- index.ts            # ToolModule composer (name, description, schema, handler)
|       |   +-- types.ts            # API response + transformed data interfaces
|       +-- tl_dns_incident_triage/
|       |   +-- ...                 # Same structure
|       +-- ... (84 tool directories total)
|
+-- package.json                    # Scripts: dev, deploy, typecheck, test
+-- tsconfig.json                   # strict, noUncheckedIndexedAccess, ES2022, bundler
+-- vitest.config.ts                # Test runner config
+-- wrangler.toml                   # Cloudflare Worker config (entry: src/index.ts)
+-- DOD_CHECKLIST.md                # 35/35 Definition of Done checks
+-- VALIDATION_REPORT.md            # 257/257 endpoint validation against OpenAPI spec
```

---

## Request Flow

```
  HTTP POST (JSON-RPC 2.0)
  Authorization: Bearer <hugr-key>
  CF-API-TOKEN: <cloudflare-token>
  Body: { method, params, id }
        |
        v
  [1] index.ts::fetch()
        |
        v
  [2] server.ts::handleRequest()
        |
        +---> [OPTIONS?] return CORS 204
        |
        v
  [3] identity.authenticate() (inlineJwtIdentity / @hugr/kernel/identity)
        |  - Extract HuGR key from Authorization header
        |  - Dev mode: HUGR_DEV_MODE=true accepts any key as pro
        |  - Extract CF token from CF-API-TOKEN header (extras.providerToken)
        |  - Returns: User { id, plan, scopes, extras }
        |
        v
  [4] Parse JSON-RPC body
        |
        +---> [initialize?] return { protocolVersion, serverInfo, capabilities }
        +---> [tools/list?] return 84 tool definitions (name, description, inputSchema)
        |
        v
  [5] createServer tier + scope + rate-limit checks (@hugr/kernel/mcp)
        |  - Tier check: free users blocked from premium tools
        |  - Scope check: required_scope subset enforcement
        |  - Rate limit: 100 req / 60 s per user (default policy)
        |
        v
  [6] Zod schema validation
        |  - tool.schema.parse(arguments)  (schema lives on ToolModule, not a central registry)
        |  - Failure: ZodError -> 400 with field-level details
        |
        v
  [7] buildProvider(user, env) → CloudflareClient
        |  - BYOK: extracts apiToken from user.extras.providerToken (the caller's
        |    per-request CF-API-TOKEN header). No env.CLOUDFLARE_API_TOKEN fallback.
        |  - Throws ToolExecutionError("auth_missing", "Missing Cloudflare credentials") if absent
        |  - Returns CloudflareClient({ apiToken })
        |
        v
  [8] Tool handler execution: handler(parsedParams, ctx)
        |
        |  Handler internals (typical pattern):
        |  a. Fetch helpers call ctx.provider.get<T>(path, params)
        |  b. Promise.allSettled for parallel API calls (resilient)
        |  c. Transform raw API data into domain objects
        |  d. Format as CSV (RFC 4180) via formatCSV()
        |  e. enforceTokenBudget(content, budget, total, shown, offset)
        |  f. Build hints array (pedagogic context for the LLM)
        |  g. Return { content, hints, pagination }
        |
        v
  [9] CloudflareClient.request() (called by handler via ctx.provider)
        |  - URL construction: CF_API_BASE + path + query params
        |  - Circuit breaker check (per-endpoint)
        |  - withRetry() wrapper:
        |      - fetch() with AbortController timeout (15s)
        |      - Authorization: Bearer <cfToken>
        |      - On HTTP error: record failure, extract error detail
        |      - On success:false (HTTP 200): throw ToolExecutionError (no retry)
        |      - On success:true: record success, return CloudflareResponse<T>
        |  - Retry: 3 attempts, exponential backoff (1s/2s/4s), jitter
        |  - Fatal (no retry): 400, 401, 403, 404, ToolExecutionError
        |  - Retryable: 429, 5xx, timeout, network errors
        |
        v
  [10] Response formatting
        |  - Wrap in JSON-RPC: { jsonrpc, id, result: { content: [{type:"text",text}], isError } }
        |
        v
  [11] Error handling (catch chain in handleRequest)
        |  - ToolExecutionError -> handleError() -> { error, message, hint }
        |  - ZodError -> 400 with field paths and messages
        |  - SyntaxError -> -32700 parse error
        |  - Unknown -> handleError() catch-all (never exposes internals)
        |
        v
  HTTP Response (200 / 400 / 401 / 403 / 429)
  Content-Type: application/json
  CORS: Access-Control-Allow-Origin: *
```

---

## Error Handling Chain

Errors flow through multiple layers, each adding classification and context:

```
Layer 1: Cloudflare API
  |  HTTP 4xx/5xx, success:false, timeout, network failure
  v
Layer 2: CloudflareClient
  |  - HTTP error: Error("Cloudflare API {status}: {detail}")
  |  - success:false: ToolExecutionError("cloudflare_error", ...)
  |  - timeout: Error("Timeout after 15000ms")
  |  - Records circuit breaker failures
  v
Layer 3: withRetry
  |  - ToolExecutionError: immediate re-throw (never retry)
  |  - 400/401/403/404: immediate re-throw (non-retryable)
  |  - 429/5xx/timeout/network: retry up to 3 times
  |  - All retries exhausted: throw last error
  v
Layer 4: Tool handler
  |  - Promise.allSettled: non-critical calls degrade gracefully
  |  - noDataError: thrown when required data is missing
  |  - Custom ToolExecutionError for business logic failures
  v
Layer 5: handleRequest (server.ts)
  |  - ToolExecutionError: handleError() -> structured ToolError
  |  - ZodError: -32602 with field-level details
  |  - SyntaxError: -32700 parse error
  |  - Unknown: handleError() catch-all -> generic message
  |  - requestId preserved in all error responses
  v
Layer 6: handleError (errors.ts)
  |  Pattern matching on error message:
  |  - "429" / "rate limit"     -> rate_limited
  |  - "401" / "Unauthorized"   -> auth_failed
  |  - "403" / "Forbidden"      -> forbidden
  |  - "timeout" / "Timeout"    -> timeout
  |  - "ECONNREFUSED"           -> network_error
  |  - "Circuit breaker open"   -> circuit_open
  |  - /5\d{2}/                 -> upstream_error
  |  - fallback                 -> internal_error
  |
  |  INVARIANT: never exposes stack traces, file paths, or API tokens
```

---

## Retry + Circuit Breaker

### Retry (`withRetry`)

| Parameter | Default | Description |
|-----------|---------|-------------|
| maxRetries | 3 | Maximum retry attempts (total calls = maxRetries + 1) |
| baseDelayMs | 1,000 | Base delay for exponential backoff |
| maxDelayMs | 10,000 | Maximum delay cap |

Delay formula: `min(baseDelay * 2^attempt, maxDelay) * jitter(0.5..1.0)`

Retryable: 429, 5xx, timeout, network errors.
Fatal (no retry): 400, 401, 403, 404, ToolExecutionError.

### Circuit Breaker (per-endpoint)

| Parameter | Value | Source |
|-----------|-------|--------|
| Failure threshold | 5 | `CIRCUIT_BREAKER_THRESHOLD` |
| Reset timeout | 60,000 ms | `CIRCUIT_BREAKER_RESET_MS` |

State machine:

```
  closed ---[5 failures]---> open ---[60s elapsed]---> half_open
    ^                                                      |
    |                                                      |
    +-------[success]----------<---------[success]---------+
                                             |
                                       [failure]
                                             |
                                             v
                                           open
```

- **Closed**: all requests pass through. Failures increment counter.
- **Open**: all requests immediately fail. After reset timeout, transitions to half_open.
- **Half-open**: allows one probe request. Success -> closed. Failure -> open.

Circuit breaker check happens OUTSIDE `withRetry` -- circuit breaker errors are not retried.

---

## Token Budget Enforcement

Every handler response passes through `enforceTokenBudget()`:

| Parameter | Concise | Detailed |
|-----------|---------|----------|
| Token budget | 2,000 | 5,000 |
| Max results | 10 | 50 |
| Hard limit | 5,000 | 5,000 |
| Chars per token | 4 | 4 |

If content exceeds budget:
1. Lines are kept until budget is reached (reserve 120 chars for pagination hint)
2. Pagination hint appended: "Showing N of M. Use offset=X for next page."
3. `truncated: true` and `pagination` info returned in result

---

## Type System

### Core types (`src/types/index.ts`)

```typescript
interface ToolResult {
  content: string;       // Formatted text (CSV sections, headers)
  hints: string[];       // Pedagogic hints for the LLM
  pagination?: PaginationInfo;
}

interface PaginationInfo {
  offset: number;
  limit: number;
  total: number;
  hasMore: boolean;
}

interface ToolError {
  error: string;         // Machine-readable: "auth_failed", "rate_limited", etc.
  message: string;       // Human-readable with context
  hint: string;          // Actionable next step
  suggestions?: string[];
}

type DetailLevel = "concise" | "detailed";
```

### Handler signature (`@hugr/kernel/tool` — `ToolModule`)

```typescript
// @hugr/kernel/tool
type ToolHandler<TInput, TProvider> = (
  input: TInput,           // Zod-validated input
  ctx: ToolContext<TProvider>,  // kernel standard context
) => Promise<ToolResult>;

// For cloudflare tools, TProvider = CloudflareClient
interface ToolContext<TProvider> {
  user: User;              // @hugr/kernel/ports
  provider: TProvider;     // CloudflareClient for this package
  clock: Clock;
  extras?: Record<string, unknown>;
}
```

### API client (`src/adapter/client.ts`)

```typescript
interface CloudflareResponse<T> {
  success: boolean;
  errors: Array<{ code: number; message: string }>;
  messages: Array<{ code: number; message: string }>;
  result: T;
  result_info?: {
    page?: number;
    per_page?: number;
    total_pages?: number;
    count?: number;
    total_count?: number;
    cursor?: string;
  };
}

class CloudflareClient {
  get<T>(path: string, params?: Record<string, string>): Promise<CloudflareResponse<T>>;
  post<T>(path: string, body?, params?): Promise<CloudflareResponse<T>>;
  put<T>(path: string, body?, params?): Promise<CloudflareResponse<T>>;
  patch<T>(path: string, body?, params?): Promise<CloudflareResponse<T>>;
  delete<T>(path: string, params?): Promise<CloudflareResponse<T>>;
}
```

### Auth types (`@hugr/kernel/ports` — `User`)

The cloudflare package no longer defines its own `HugrUser` type. Identity is handled by `@hugr/kernel/identity` (`inlineJwtIdentity`) which returns the standard `User` type. The CF-API-TOKEN is carried in `user.extras.providerToken` and extracted in `buildProvider`.

```typescript
// @hugr/kernel/ports
interface User {
  id: string;
  plan: "free" | "pro" | "team" | "enterprise";
  scopes: string[];
  extras?: Record<string, unknown>;  // providerToken lives here for CF package
}
```

---

## Test Strategy

### Unit tests (infrastructure)

Files: `src/adapter/cloudflare-errors.test.ts`, `src/adapter/cloudflare-output.test.ts`, `src/index.test.ts`

These test the infrastructure in isolation:
- Client URL construction, error handling, `success:false` behavior
- Retry logic: retryable classification, ToolExecutionError bypass, backoff
- Circuit breaker: all state transitions
- Output: CSV formatting, budget enforcement edge cases (zero budget, single line > budget)
- Errors: classification of all known patterns, no internal exposure
- Auth: key decoding, tier parsing, trial expiration, dev mode
- Rate limiting: tier gating, quota enforcement, window reset

### Handler smoke tests

Files: `tools/tl_*/handler.test.ts` (84 files, 1 test each)

Each test:
1. Mocks `globalThis.fetch` to return empty Cloudflare API responses
2. Calls the handler with minimal valid params
3. Asserts: returns `ToolResult` with non-empty content and hints array, OR throws `ToolExecutionError` (for handlers that require non-empty data)

These catch: broken imports, missing formatters, wrong argument counts, type errors at runtime.

### E2E tests

File: `src/e2e.test.ts` (4 tests)

Tests the full MCP flow: HTTP request -> auth -> parse -> handler -> API mock -> formatted response. Validates:
- Complete JSON-RPC structure
- Content contains expected data from mock
- Graceful degradation when sub-calls fail
- Cloudflare `success:false` is caught

### Server protocol tests

File: `src/server.test.ts` (13 tests)

Tests MCP protocol compliance:
- CORS handling
- `initialize`, `tools/list` methods
- Unknown tool / unknown method errors
- Auth: no key, empty key, free vs premium tier gating
- Zod validation error format
- Invalid JSON body handling
- Request ID preservation in error responses

### Test totals

| Category | Files | Tests | Location |
|----------|-------|-------|---------|
| Infrastructure (adapter + index) | 3 | ~49 | `src/adapter/*.test.ts`, `src/index.test.ts` |
| Audit + integration suites | 2 | ~117 | `src/tools/__tests__/*.test.ts` |
| Handler smoke | 84 | 84 | `src/tools/tl_*/handler.test.ts` |
| E2E | 1 | 4 | `src/e2e.test.ts` |
| Server protocol | 1 | 13 | `src/server.test.ts` |
| **Total** | **91** | **~267** | — |
