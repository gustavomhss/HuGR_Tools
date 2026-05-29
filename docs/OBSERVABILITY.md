# Observability — Structured Logging, Metrics, and Health

**Scope:** `@hugr/kernel/mcp` observability primitives.
**Files:** `packages/kernel/src/mcp/{logging,metrics,health}.ts`

---

## 1. Log schema

Every tool call emits exactly one structured JSON line via `LogSink.write`.

```json
{
  "ts":        "2026-05-28T12:00:00.000Z",
  "level":     "info",
  "kind":      "tool_call",
  "requestId": 1,
  "toolName":  "cf_zone_readiness_check",
  "userId":    "u1",
  "plan":      "pro",
  "durationMs": 342,
  "status":    "ok"
}
```

| Field | Type | Notes |
|---|---|---|
| `ts` | ISO-8601 string | Wall-clock at log emit time |
| `level` | `"info"` \| `"warn"` | `"warn"` on error path, `"info"` on success |
| `kind` | `"tool_call"` | Fixed discriminator |
| `requestId` | string \| number \| null | JSON-RPC request `id` |
| `toolName` | string | Resolved tool name |
| `userId` | string | Authenticated user ID |
| `plan` | string | User's billing plan (`free`, `pro`, `enterprise`) |
| `durationMs` | number | Handler wall-clock ms |
| `status` | `"ok"` \| `"error"` | Outcome |
| `errorCode` | string (optional) | Present only on error path |

### Wiring a log sink

```ts
// packages/my-pkg/src/server.ts
import { createLogger, consoleLogSink } from "@hugr/kernel/mcp";

const log = createLogger(consoleLogSink); // or your custom LogSink

// Inside your tool dispatch wrapper:
log({ toolName, userId: user.id, plan: user.plan, requestId, durationMs, status });
```

The default export is `nullLogSink` — no log output until you wire a sink.

---

## 2. Metric labels

Each tool call emits a burst of 3 metric events via `MetricsSink`:

| Event | Type | When |
|---|---|---|
| `inc("tool_calls", labels)` | counter | Always |
| `inc("tool_errors", labels)` | counter | Error path only |
| `observe("tool_duration_ms", ms, labels)` | histogram | Always |

Standard label map:

```ts
{ tool_name: "cf_zone_readiness_check", plan: "pro", status: "ok" }
```

### Wiring a metrics sink

```ts
import { recordToolMetrics } from "@hugr/kernel/mcp";
import type { MetricsSink } from "@hugr/kernel/mcp";

// Cloudflare Analytics Engine example:
const sink: MetricsSink = {
  inc: (metric, labels) =>
    env.ANALYTICS.writeDataPoint({ indexes: [metric], blobs: [labels.tool_name] }),
  observe: (metric, value, labels) =>
    env.ANALYTICS.writeDataPoint({ doubles: [value], blobs: [labels.tool_name] }),
};

// Then at dispatch time:
recordToolMetrics(sink, toolName, user.plan, durationMs, status);
```

Use `nullMetricsSink` (the default) for zero-cost no-op. Only swap in a real sink when a backend is available.

---

## 3. Health endpoint

`createHealthHandler` returns a `Request → Response` function for `/healthz`.

### Shallow (default)

```
GET /healthz
→ 200 {"status":"ok","server":"hugr-cloudflare","version":"1.0.0","toolCount":84,"uptime_s":3600}
```

### Deep ping

```
GET /healthz?deep=1
→ 200 {"status":"ok",...,"providerPing":"ok"}

# If provider auth fails:
→ 200 {"status":"degraded",...,"providerPing":"error","providerError":"auth token invalid"}
```

Health always returns **HTTP 200** — a degraded status is expressed in the body, not the status code. This prevents load balancers from pulling the instance on transient provider hiccups.

### Wiring the health handler

```ts
// packages/my-pkg/src/index.ts
import { createHealthHandler } from "@hugr/kernel/mcp";
import { createServer } from "@hugr/kernel/mcp";

const tools = [...];
const server = createServer({ name, version, identity, tools, buildProvider });

const healthz = createHealthHandler({
  name,
  version,
  toolCount: tools.length,
  // Optional: ping your provider to surface auth issues:
  pingProvider: async () => {
    const provider = buildProvider(serviceUser, env);
    await provider.ping();          // throws if unreachable
  },
});

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const { pathname } = new URL(request.url);
    if (pathname === "/healthz") return healthz(request);
    return server.handleRequest(request, env as Record<string, unknown>);
  },
};
```

---

## 4. Integration is opt-in

All three primitives are **additive exports** — they do not change the behaviour of
`createServer` for existing callers. Wire them when you want observability:

| Module | Entry point | Default |
|---|---|---|
| `packages/kernel/src/mcp/logging.ts` | `createLogger(sink?)` | `nullLogSink` (no-op) |
| `packages/kernel/src/mcp/metrics.ts` | `recordToolMetrics(sink, ...)` | `nullMetricsSink` (no-op) |
| `packages/kernel/src/mcp/health.ts` | `createHealthHandler(config)` | standalone — not auto-mounted |

See `packages/kernel/src/mcp/index.ts` for the full export list.
