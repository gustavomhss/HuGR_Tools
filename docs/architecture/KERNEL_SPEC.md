# Kernel Spec — `@hugr/kernel`

**Status:** Spec v1 — frozen for L1 implementation.
**Companion:** [ADR-001](./ADR-001-modular-monolith.md), [MIGRATION_PLAYBOOK.md](./MIGRATION_PLAYBOOK.md), [RATELIMIT.md](./RATELIMIT.md).

This is the source of truth. The kernel implementation must match these signatures exactly. L2 agents migrating packages must consume from these public exports — no copies, no re-implementations.

## Public surface

`@hugr/kernel` exports the following modules:

```
@hugr/kernel                 # re-exports of everything below
@hugr/kernel/ports           # Identity, Clock — abstract ports
@hugr/kernel/http            # BaseHttpClient, withRetry, CircuitBreaker, HttpError
@hugr/kernel/formatter       # output utils, errors (ToolExecutionError, handleError), sanitize
@hugr/kernel/mcp             # createServer, ServerConfig, AuditEvent, observability (logging, metrics, health)
@hugr/kernel/tool            # ToolModule, ToolContext, ToolResult, PaginationInfo, ToolError
```

## Ports

### `Identity` — preenchido pelo host (Worker hoje, the host amanhã)

```ts
// @hugr/kernel/ports
export type Plan = "free" | "pro" | "team" | "enterprise";

export interface User {
  id: string;
  plan: Plan;
  scopes: string[];          // mirrors the introspection endpoint (e.g. "hugr:tools", "hugr:org")
  // host-specific extras live in `extras`, opaque to tools
  extras?: Record<string, unknown>;
}

export interface IdentityProvider {
  /**
   * Authenticate the inbound request and return a User.
   * Throws ToolExecutionError("auth_missing" | "auth_invalid") on failure.
   */
  authenticate(request: Request, env: Record<string, unknown>): User | Promise<User>;
}
```

### `Clock` — para teste determinístico

```ts
export interface Clock {
  now(): number; // unix ms
}
export const systemClock: Clock;
```

## HTTP

### `BaseHttpClient` — provider-agnostic

```ts
// @hugr/kernel/http
export interface HttpClientConfig {
  baseUrl: string;
  headers?: Record<string, string>;       // static headers (e.g. Authorization)
  timeoutMs?: number;
  retry?: RetryPolicy;
  circuitBreaker?: CircuitBreakerPolicy;
}

export interface RequestOptions {
  query?: Record<string, string | undefined>;
  body?: unknown;
  headers?: Record<string, string>;
  signal?: AbortSignal;
}

export class BaseHttpClient {
  constructor(config: HttpClientConfig);

  protected request<T>(
    method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE",
    path: string,
    opts?: RequestOptions,
  ): Promise<T>;

  get<T>(path: string, opts?: RequestOptions): Promise<T>;
  post<T>(path: string, opts?: RequestOptions): Promise<T>;
  put<T>(path: string, opts?: RequestOptions): Promise<T>;
  patch<T>(path: string, opts?: RequestOptions): Promise<T>;
  delete<T>(path: string, opts?: RequestOptions): Promise<T>;
}

export function withRetry<T>(fn: () => Promise<T>, policy?: RetryPolicy): Promise<T>;
export class CircuitBreaker { /* ... */ }
```

Providers extend `BaseHttpClient` and override `request` *only if* they have a non-standard envelope. Example: Cloudflare's `{ success, errors, result }` wrapping is unwrapped in the Cloudflare adapter, **not in the kernel**.

## Formatter

```ts
// @hugr/kernel/formatter
export class ToolExecutionError extends Error {
  constructor(
    // Typed as string so packages can use domain-specific codes (e.g.
    // "validation_error", "zone_not_found") without being restricted to
    // the kernel ErrorCode union.  W3 widened this from ErrorCode to string.
    public readonly code: string,  // domain codes allowed (validation_error, zone_not_found, etc.)
    message: string,
    public readonly hint: string,
    public readonly suggestions?: string[],
  );
}

export type ErrorCode =
  | "auth_missing" | "auth_invalid" | "auth_failed"
  | "forbidden" | "tier_restricted" | "rate_limited"
  | "no_data" | "invalid_params" | "provider_error" | "internal";

export interface ToolError {
  error: ErrorCode;
  message: string;
  hint: string;
  suggestions?: string[];
}

export function handleError(err: unknown): ToolError;
export function sanitizeForError(value: unknown): string;

// Output helpers (CSV, token-budget enforcement) — moved verbatim from cloudflare/formatter/output
export function formatCSV(rows: Array<Record<string, unknown>>): string;
export function enforceTokenBudget(text: string, budget: number): string;
export function getTokenBudget(env?: Record<string, unknown>): number;
export function getMaxResults(env?: Record<string, unknown>): number;
```

### Single `ToolExecutionError` class identity contract

**All packages must re-export `ToolExecutionError` from `@hugr/kernel/formatter`, never declare a local copy.**

The kernel's `createServer` uses `instanceof ToolExecutionError` to classify errors and route them to `handleError`. If a package declares its own `class ToolExecutionError extends Error`, that class has a different object identity — `instanceof` checks fail, errors fall through to the catch-all path, and the structured `code`/`hint` fields are lost.

This rule extends to all files that throw error objects: handlers, identity providers, `buildProvider` factories, and any utility shared between tools. Importing from `@hugr/kernel/formatter` is the only conformant path.

L2 migration agents enforce this during package audits: `grep -r "class ToolExecutionError" packages/` must return empty outside `packages/kernel/`.

## Tool contract

```ts
// @hugr/kernel/tool
import type { ZodType } from "zod";
import type { User } from "../ports";

export interface PaginationInfo {
  /** Total items available across all pages (if known). */
  totalItems?: number;
  /** Items included in this response. */
  shownItems?: number;
  /** Current offset/cursor. */
  offset?: number | string;
  /** Cursor / token to request the next page. */
  nextCursor?: string;
  /** Whether more items exist after this page. */
  hasMore?: boolean;
}

export interface ToolResult {
  content: string;
  hints?: string[];
  /** Optional pagination metadata for tools that page their output. */
  pagination?: PaginationInfo;
}

export interface ToolContext<TProvider = unknown> {
  user: User;
  provider: TProvider;
  clock: Clock;
  /**
   * Optional host environment (CF Workers env, Node process.env analog, etc.).
   * Handlers may read deployment-time configuration (e.g. HUGR_TOKEN_BUDGET)
   * to thread into adapter formatters. May be undefined for tests / stdio dev.
   */
  env?: Record<string, unknown>;
  // host extras (e.g. KV bindings) — opaque, off the hot path
  extras?: Record<string, unknown>;
}

export interface ToolModule<TInput = Record<string, unknown>, TProvider = unknown> {
  /** Tool id, e.g. "cf_zone_readiness_check". */
  name: string;
  /** Short description for tools/list. */
  description: string;
  /** Zod schema for input validation. */
  schema: ZodType<TInput>;
  /** Free-form tags (mirrors the host's MCP_TOOL.tags). */
  tags?: string[];
  /** If true, requires plan != "free" or scope "hugr:tools". */
  premium?: boolean;
  /**
   * Scopes required for Maestro to expose this tool to a caller.
   * Populated at manifest-build time by deterministic mapping;
   * source tool files do NOT set this field.
   * Shape: ["hugr:toolkits:read", "hugr:toolkits:provider:<name>", ...]
   */
  required_scope?: string[];
  /** The handler. Pure: receives validated input + ctx. */
  handler: (input: TInput, ctx: ToolContext<TProvider>) => Promise<ToolResult>;
}
```

## MCP server

```ts
// @hugr/kernel/mcp
import type { IdentityProvider } from "../ports";
import type { ToolModule } from "../tool";
import type { LogSink } from "./logging";
import type { MetricsSink } from "./metrics";

export interface ServerConfig<TProvider> {
  name: string;              // e.g. "hugr-cloudflare"
  version: string;
  identity: IdentityProvider;
  tools: ToolModule<any, TProvider>[];
  /** Builds the provider client from the authenticated user + env. */
  buildProvider: (user: User, env: Record<string, unknown>) => TProvider;
  /** Optional rate-limit policy (defaults to 100 req / 60 s per user). */
  rateLimit?: RateLimitPolicy;
  /** CORS headers that the host accepts in addition to the defaults. */
  corsHeaders?: string[];
  /**
   * Allowed CORS origins. Use `"*"` (the default) for development.
   * In production (NODE_ENV=production) a wildcard emits console.warn.
   * Hosts must supply an explicit allow-list for production deployments.
   */
  corsOrigins?: string[] | "*";
  /**
   * Sink for post-call audit events. Default is a no-op.
   * Each authenticated tool call emits one `AuditEvent` after the handler returns.
   */
  auditSink?: (event: AuditEvent) => void;
  /**
   * Structured log sink for tool-call events. Default is `nullLogSink` (no-op).
   * Each tool/call dispatch emits one `ToolCallLogEntry`.
   * Added in Wave 3.
   *
   * @example logSink: { write: (e) => console.log(JSON.stringify(e)) }
   */
  logSink?: LogSink;        // W3-added
  /**
   * Metrics sink for tool-call counters and histograms. Default is `nullMetricsSink` (no-op).
   * Emits: tool_calls counter, tool_errors counter (on error), tool_duration_ms histogram.
   * Added in Wave 3.
   *
   * @example metricsSink: { inc: (m, l) => ..., observe: (m, v, l) => ... }
   */
  metricsSink?: MetricsSink; // W3-added
}

export interface ServerInstance {
  handleRequest(request: Request, env: Record<string, unknown>): Promise<Response>;
  listTools(): Array<{ name: string; description: string; inputSchema: unknown }>;
}

export function createServer<TProvider>(config: ServerConfig<TProvider>): ServerInstance;
```

### Module-level state

Two module-level singletons are shared across all requests processed by the same Worker instance:

| Name | Type | Home | Semantics |
|---|---|---|---|
| `rateLimitStore` | `Map<string, RateLimitEntry>` | `packages/kernel/src/mcp/server.ts` | Per-user sliding-window counters. Key = `"rl:{userId}"`. Entries are lazily evicted (up to 50 per reset event) to bound memory in long-lived Workers. Resets to empty on cold-start. |
| `sharedCircuitBreaker` | `CircuitBreaker` (singleton) | `packages/shared/src/datadog/circuitBreaker.ts` | Shared across all `DatadogClient` instances that do not inject their own breaker. Ensures cross-request failure isolation works (a Datadog endpoint that accumulates failures opens for all subsequent requests, not just the one that triggered the last failure). Resets are available via `sharedCircuitBreaker.resetAll()` — used in tests. |

`rateLimitStore` is not accessible outside `packages/kernel/src/mcp/server.ts`. `sharedCircuitBreaker` is exported from `@hugr-datadog/shared` and consumed by `DatadogClient` — it is not part of the kernel module. Hosts that need persistent state beyond a single Worker instance must inject it via `extras`.

### JSON Schema output

`tools/list` serialises each tool's Zod schema via **`z.toJSONSchema(tool.schema)`** (Zod's built-in `toJSONSchema` helper, draft 2020-12). The `$schema` field is **stripped** from every emitted schema — the manifest build pipeline also omits it — so consumers receive clean `{ type, properties, required, ... }` objects without the meta-schema URI. This matches the output of `scripts/build-manifests.ts`.

### Supported MCP methods

| Method | Supported | Notes |
|---|---|---|
| `initialize` | Yes | Returns `{ protocolVersion, serverInfo, capabilities }` |
| `tools/list` | Yes | Returns all registered tools with JSON Schema `inputSchema` |
| `tools/call` | Yes | Full lifecycle: tier check → scope check → rate limit → validate → handler |
| `notifications/initialized` | Yes (handled) | The server handles this method by returning a 200 response with an empty result object. This satisfies the spec's "one-way notification" contract while still acknowledging client lifecycle handshakes. |

**Not supported:** `shutdown`, `ping`, `logging/setLevel`, `resources/*`, `prompts/*`. The kernel server is a stateless HTTP request handler — it has no concept of persistent sessions.

`createServer` is responsible for the whole HTTP/JSON-RPC lifecycle:

1. CORS preflight.
2. `identity.authenticate(request, env)` → `User`.
3. Parse JSON-RPC body, dispatch `initialize` / `tools/list` / `tools/call`.
4. On `tools/call`:
   - look up `ToolModule` by name;
   - if `premium && user.plan === "free"` → `tier_restricted`;
   - apply `rateLimit` (if configured);
   - validate input with `tool.schema.parse(...)`;
   - call `buildProvider(user, env)` to get the provider client;
   - call `tool.handler(input, { user, provider, clock, env, extras })`;
   - convert thrown errors to clean `ToolResult` (graceful degradation, mirrors current cloudflare behavior).
5. Error envelopes use `handleError(...)` → `ToolError`.

### Observability extensions

All exports below are re-exported from `@hugr/kernel/mcp`.

**Logging** (`@hugr/kernel/mcp` — `logging.ts`)

- `createLogger(sink?: LogSink): (fields) => void` — factory; returns a per-call log function
- `nullLogSink: LogSink` — no-op sink (default)
- `consoleLogSink: LogSink` — stdout JSON sink (CF Workers + local dev)
- `LogSink` — interface: `{ write(entry: ToolCallLogEntry): void }`
- `ToolCallLogEntry` — interface: `{ ts, level, kind, requestId, toolName, userId, plan, durationMs, status, errorCode? }`

**Metrics** (`@hugr/kernel/mcp` — `metrics.ts`)

- `nullMetricsSink: MetricsSink` — no-op sink (default)
- `recordToolMetrics(sink, toolName, plan, durationMs, status)` — emits the standard 3-event burst per tool call
- `toolCallLabels(toolName, plan, status): MetricLabels` — builds the standard label map
- `MetricsSink` — interface: `{ inc(metric, labels), observe(metric, value, labels) }`
- `CounterMetric` — `"tool_calls" | "tool_errors"`
- `HistogramMetric` — `"tool_duration_ms"`
- `MetricLabels` — `Record<string, string>`

**Health** (`@hugr/kernel/mcp` — `health.ts`)

- `createHealthHandler(config, startTime?): (request) => Promise<Response>` — factory for `GET /healthz`
- `HealthResponse` — interface: `{ status, server, version, toolCount, uptime_s, providerPing?, providerError? }`
- `HealthHandlerConfig` — interface: `{ name, version, toolCount, pingProvider? }`

**Audit** (`@hugr/kernel/mcp` — `types.ts`)

- `AuditEvent` — interface emitted after each authenticated tool call:

```ts
interface AuditEvent {
  ts: string;         // ISO-8601 timestamp
  userId: string;     // authenticated user id
  plan: string;       // billing plan at call time
  toolName: string;   // tool that was invoked
  status: "ok" | "error";
  durationMs: number; // handler wall-clock time in ms
}
```

Hosts inject a real sink via `ServerConfig.auditSink`. The default is a no-op.

## Sink contract

`auditSink`, `logSink`, and `metricsSink` are dispatched via `queueMicrotask`
AFTER `jsonResponse()` is constructed and returned by the kernel. They MUST NOT
block the `tools/call` response path.

**Sinks MAY:**
- return `void` or `Promise<void>`
- throw synchronously (caught by the surrounding `try/catch` in the microtask)
- return a rejected promise (caught by `.catch` + `console.warn`)

**Sinks MUST NOT:**
- perform synchronous blocking I/O in the microtask callback
- assume they are called before the HTTP response bytes are written

**Guarantee:** All sink failures are caught independently; they do not affect
response status or content. Unhandled async rejections from sinks are logged as
`console.warn` and dropped.

**Implementation (W11-SINK-CONTRACT):** Added in `packages/kernel/src/mcp/server.ts`.
The response is built first via `const response = jsonResponse(...)`, then three
independent `queueMicrotask(() => { ... })` calls schedule the sink dispatches.
The `return response` statement follows immediately. `queueMicrotask` is
available in Node ≥ 11, Bun, and Cloudflare Workers (V8 2020+). Equivalent to
`Promise.resolve().then(() => ...)`.

**Verification (BENCH-EVIL S7):** With a 50 ms slow sink, `handleRequest`
returns in ~14 ms — well under the sink delay. The sink fires asynchronously
after the response object is available to the HTTP layer.

## Navigation invariants (anti-god-file)

The kernel enforces by *construction* that the following god-files never come back:

- **No global `tools/descriptions.ts`.** Each tool's description lives on its `ToolModule.description`. `createServer` builds the `tools/list` payload directly from `tools[]`.
- **No global `schemas/index.ts` registry.** Each `ToolModule` carries its own `schema`. The kernel does not require a separate registry.
- **No 500+ LOC handler files.** When a handler grows beyond ~300 LOC, split into `handler.ts` + `fetchers.ts` + `synthesize.ts` colocated under `tools/tl_*/`.

L2 agents enforce these during migration (see playbook).

## Anti-spec (what the kernel must NOT do)

- Decode HuGR API keys, validate plans, or talk to the introspection endpoint. That's the **IdentityProvider implementation's** job. The kernel only consumes the resulting `User`.
- Know about specific providers (Cloudflare/Stripe/AWS). The kernel is provider-agnostic.
- Persist anything. No DO, no KV, no DB. Hosts inject via `extras` if they need persistence.
- Define rate-limit numbers. Hosts pass a `RateLimitPolicy`. Kernel only enforces.

## Identity providers

Two concrete `IdentityProvider` implementations ship with the kernel. Both live under `packages/kernel/src/identity/` and are re-exported from `@hugr/kernel/identity`.

### `inlineJwtIdentity` (current default)

Decodes a base64-encoded JSON payload carried in the Authorization (or custom) header. No network call. Suitable for dev, CI, and for packages that issue keys directly.

File: `packages/kernel/src/identity/inline-jwt.ts`

### `hugrAuthIdentity` (the host integration)

Delegates authentication to a remote HuGR auth service by `POST`ing the bearer token to a configurable `/introspect` endpoint. Intended as the production identity provider once the host integration (Strategy B, `docs/handoff/HOST_INTEGRATION.md`) is live.

File: `packages/kernel/src/identity/hugr-auth.ts`

```ts
// packages/kernel/src/identity/hugr-auth.ts
export interface HugrAuthIdentityConfig {
  /** Required. The the host's /introspect URL. */
  introspectUrl: string;
  /** Optional. Request header carrying the bearer token. Default: "Authorization". */
  headerName?: string;
  /** Optional. Client-side cache TTL in ms. Default: 60_000. Set 0 to disable. */
  cacheTtlMs?: number;
  /** Optional. Timeout for the /introspect HTTP request in ms. Default: 5_000. */
  timeoutMs?: number;
  /** Optional. Custom fetch — for tests / DI. Defaults to global fetch. */
  fetch?: typeof fetch;
}

export function hugrAuthIdentity(config: HugrAuthIdentityConfig): IdentityProvider;
```

**Behaviour:**

1. Reads bearer from `request.headers[headerName]` (strips `"Bearer "` prefix). Throws `auth_missing` if absent.
2. Looks up an in-memory cache; if hit and not expired, returns cached `User`.
3. `POST {key: bearer}` to `introspectUrl` with a timeout signal. Network error → `auth_failed`.
4. Parses `{active, claims}`. `active:false` → `auth_invalid`. Otherwise maps:
   `User = { id: claims.client_id, plan: claims.plan, scopes: claims.scopes, extras: claims }`.
5. Stores in cache with TTL = `min(cacheTtlMs, claims.expires_at - now)`. Entries with past `expires_at` are not cached.

**One-line swap from `inlineJwtIdentity`:**

```ts
// Before:
import { inlineJwtIdentity } from "@hugr/kernel/identity";
const identity = inlineJwtIdentity({ headerName: "Authorization", devModeEnvKey: "HUGR_DEV_MODE" });

// After (production the host integration):
import { hugrAuthIdentity } from "@hugr/kernel/identity";
const identity = hugrAuthIdentity({ introspectUrl: env.HUGR_INTROSPECT_URL });
```

**Error codes thrown:**

| Code | Condition |
|---|---|
| `auth_missing` | Authorization header absent or malformed |
| `auth_invalid` | `active: false` from /introspect |
| `auth_failed` | Network/transport error, or missing `client_id` in claims |

**Tests:** `packages/kernel/test/identity/hugr-auth.test.ts` — 10 tests covering: happy path, missing header, transport error, `active:false`, expired claim (not cached), cache hit, custom header name, cache disabled, extras mapping, missing `client_id`.

---

## Compatibility checklist (what L2 agents check after migrating one package)

1. `import` of `@hugr/kernel` succeeds; no path imports of cross-package internals.
2. The package's `manifest.ts` exports `ToolModule[]` and nothing else gets imported from `tools/`.
3. The package no longer defines its own `formatter/*`, `middleware/*`, or `constants.ts` beyond provider config.
4. `pnpm -F @hugr/<pkg> test` (or `npm test -w @hugr/<pkg>`) — all tests green.
5. `grep -r "process.env\|env\[" src/tools/` returns empty for tools (tools only see `ctx`).
