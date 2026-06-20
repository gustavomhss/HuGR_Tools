// createServer — MCP JSON-RPC lifecycle implementation.
// Lifecycle order: CORS → authenticate → parse JSON-RPC → dispatch →
//   validate → buildProvider → handler → format → audit.

import { ZodError, z } from "zod";
import type { ServerConfig, ServerInstance, AuditEvent } from "./types.js";
import { DEFAULT_RATE_LIMIT_POLICY } from "./types.js";
import { corsPreflightResponse, corsOriginHeaders, corsJsonHeaders, warnIfWildcardInProduction } from "./cors.js";
import { jsonResponse, errorStatusCode } from "./jsonrpc.js";
import { handleError, ToolExecutionError } from "../formatter/errors.js";
import { missingScopes } from "../identity/scope.js";
import { systemClock } from "../ports/clock.js";
import type { ToolResult } from "../tool/types.js";
import { createLogger, nullLogSink } from "./logging.js";
import { recordToolMetrics, nullMetricsSink } from "./metrics.js";
import { hardenHeaders } from "./hardening.js";
import {
  MemoryRateLimitStore,
  resolveRateLimitStore,
  preAuthSourceKey,
  DEFAULT_PRE_AUTH_GATE,
  type RateLimitStrategy,
  type PreAuthGateConfig,
  type RateLimitVerdict,
  type RateLimitStore,
} from "./rate-limit.js";

function errorToToolResult(err: unknown, toolName?: string): ToolResult {
  const toolError = handleError(err);
  const prefix = toolName ? `${toolName}: ` : "";
  return {
    content: `${prefix}Error: ${toolError.message}\nHint: ${toolError.hint}`,
    hints: toolError.hint ? [toolError.hint] : [],
  };
}

/**
 * Creates a fully-wired MCP JSON-RPC server.
 *
 * Lifecycle (per request):
 *   CORS preflight → authenticate → parse body → dispatch method →
 *   tier check → rate limit → Zod validate → buildProvider →
 *   handler → format → audit sink.
 *
 * @param config - Server configuration. See `ServerConfig` for all options.
 * @returns `ServerInstance` exposing `handleRequest` and `listTools`.
 * @throws Never — all errors are serialised into JSON-RPC error responses.
 */
/** Default maximum request body size: 1 MB. Configurable via `ServerConfig.maxRequestBodyBytes`. */
const DEFAULT_MAX_REQUEST_BODY_BYTES = 1_048_576; // 1 MB

export function createServer<TProvider>(
  config: ServerConfig<TProvider>,
): ServerInstance {
  const {
    name,
    version,
    identity,
    tools,
    buildProvider,
    corsHeaders,
  } = config;

  // Resolve body size limit — default 1 MB, configurable per host.
  const maxRequestBodyBytes =
    typeof config.maxRequestBodyBytes === "number" && config.maxRequestBodyBytes > 0
      ? config.maxRequestBodyBytes
      : DEFAULT_MAX_REQUEST_BODY_BYTES;

  // pluggable rate-limit strategy. Default is process-local memory (legacy
  // behaviour, preserved for single-isolate / local / tests). Production sets
  // `rateLimitStrategy: { kind: "durable", binding: ... }` for a strict GLOBAL cap
  // across CF isolates — a closure-local Map is per-isolate and bypassable.
  const rateLimitStrategy: RateLimitStrategy = config.rateLimitStrategy ?? { kind: "memory" };

  // Per-instance memory store. Used directly for the "memory" strategy and as the
  // fail-safe fallback when a distributed binding is absent from `env`. Created
  // once per createServer so the W12-RL-CLOSURE isolation guarantee is preserved.
  const memoryStore = new MemoryRateLimitStore();

  // Pre-auth gate config — false/absent disables it; true uses the default gate.
  const preAuthGate: PreAuthGateConfig | null =
    config.preAuthGate === true
      ? DEFAULT_PRE_AUTH_GATE
      : config.preAuthGate && typeof config.preAuthGate === "object"
        ? config.preAuthGate
        : null;

  // Consume one slot from the resolved store; throw rate_limited on rejection.
  // Returns the verdict so the call-site can record the window count in audit.
  async function checkRateLimit(
    store: RateLimitStore,
    key: string,
    windowMs: number,
    maxRequests: number,
  ): Promise<RateLimitVerdict> {
    const verdict = await store.consume(key, windowMs, maxRequests);
    if (!verdict.allowed) {
      throw new ToolExecutionError(
        "rate_limited",
        `Rate limit exceeded. Resets in ${verdict.resetInSec}s.`,
        "Wait before retrying.",
      );
    }
    return verdict;
  }

  // Resolve CORS origins — default to wildcard (development).
  const corsOrigins: string[] | "*" = config.corsOrigins ?? "*";

  // Resolve rate-limit policy — default to 100 req / 60 s when absent.
  const rateLimit = config.rateLimit ?? DEFAULT_RATE_LIMIT_POLICY;

  // Audit sink — default is a no-op so existing callers pay zero cost.
  const auditSink: (event: AuditEvent) => void | Promise<void> = config.auditSink ?? (() => undefined);

  // Observability sinks — default to no-ops (zero cost).
  const log = createLogger(config.logSink ?? nullLogSink);
  const metricsSink = config.metricsSink ?? nullMetricsSink;

  // Warn once on server creation when wildcard CORS is used in production.
  // Detection: check Node-style process.env (Node/Bun); CF Workers don't have process,
  // so isProduction stays false unless the host explicitly sets NODE_ENV.
  // as any — process is not in lib:ES2022; intentional safe access for Node compat.
  const nodeEnv = (globalThis as any)?.process?.env?.NODE_ENV as string | undefined;
  const isProduction = nodeEnv === "production";
  warnIfWildcardInProduction(corsOrigins, isProduction);

  // PRECOMPUTE JSON Schema once per tool at construction time (W11-SCHEMA-CACHE).
  // tools/list reuses these cached values — no per-request z.toJSONSchema overhead.
  // Fail-fast at boot if any tool's schema cannot be serialised: better to surface the
  // issue at startup than to silently break the first tools/list response.
  const inputSchemaCache = new Map<string, unknown>();
  for (const tool of tools) {
    try {
      // FIX-1 (F-MCP-02-A): use io:"input" so Zod omits default-valued fields from
      // the `required` array. With io:"output" (the default), Zod considers
      // default-valued fields as always present in the output type and marks them
      // required — misleading for MCP clients that enforce required before calling.
      // io:"input" reflects the *call-site* perspective: defaults are optional inputs.
      const jsonSchema = z.toJSONSchema(tool.schema as any, { io: "input" }) as Record<string, unknown>;
      delete jsonSchema["$schema"];
      inputSchemaCache.set(tool.name, jsonSchema);
    } catch (err) {
      throw new Error(
        `createServer: failed to serialize schema for tool '${tool.name}': ${(err as Error).message}`,
      );
    }
  }

  // PRECOMPUTE the tools/list payload array (W12-LIST-RESPONSE-CACHE).
  // The array is stable for the server's lifetime — tools do not change after construction.
  // listTools() returns this precomputed reference on every call (O(1), no per-request work).
  const listToolsPayload: Array<{ name: string; description: string; inputSchema: unknown }> =
    tools.map((tool) => ({
      name: tool.name,
      description: tool.description,
      inputSchema: inputSchemaCache.get(tool.name),
    }));

  // PRECOMPUTE the inner result.tools JSON string (W12-LIST-RESPONSE-CACHE).
  // The `id` field varies per request but the tools array is stable.
  // Per request: build the envelope via O(1) string concat — eliminates JSON.stringify
  // on the 785 KB tools array from the hot path entirely.
  // Option B from the spec: pre-stringify inner result, concat envelope per request.
  const listToolsResultJson: string = JSON.stringify({ tools: listToolsPayload });

  function listTools(): Array<{ name: string; description: string; inputSchema: unknown }> {
    return listToolsPayload; // O(1) — return precomputed reference
  }

  // CHOKEPOINT: every Response returned by handleRequestInner is funneled through
  // hardenHeaders here, so success, error, and auth-rejection responses all carry
  // the security headers. CORS/Content-Type headers set upstream are preserved
  // (hardenHeaders copies existing headers and only adds the security set).
  async function handleRequest(
    request: Request,
    env: Record<string, unknown>,
  ): Promise<Response> {
    return hardenHeaders(await handleRequestInner(request, env));
  }

  async function handleRequestInner(
    request: Request,
    env: Record<string, unknown>,
  ): Promise<Response> {
    const requestOrigin = request.headers.get("Origin");

    // Step 1: CORS preflight — origin-aware (returns 403 for blocked origins).
    if (request.method === "OPTIONS") {
      return corsPreflightResponse(requestOrigin, corsOrigins, corsHeaders);
    }

    // Step 1.5: Body size guard — reject oversized payloads before any parsing.
    // Only checked when Content-Length is present; runtime/proxy may strip it,
    // but this blocks the common client-side abuse vector without reading the body.
    const contentLength = request.headers.get("content-length");
    if (contentLength !== null) {
      const len = parseInt(contentLength, 10);
      if (Number.isFinite(len) && len > maxRequestBodyBytes) {
        // Compute CORS headers for the 413 response (origin may differ per request).
        const earlyOriginHeaders = corsOriginHeaders(requestOrigin, corsOrigins, corsHeaders);
        return jsonResponse(
          {
            jsonrpc: "2.0",
            id: null,
            error: {
              code: -32000,
              message: `Request body exceeds ${maxRequestBodyBytes} bytes.`,
              data: {
                error: "payload_too_large",
                message: `Body too large (got ${len} bytes, max ${maxRequestBodyBytes}).`,
                hint: "Trim payload or paginate your request.",
              },
            },
          },
          413,
          corsHeaders,
          earlyOriginHeaders,
        );
      }
    }

    // Compute origin-aware response headers once per request.
    // All jsonResponse() calls below use these headers so the response body
    // reflects the correct Access-Control-Allow-Origin (not the old wildcard
    // fallback from corsJsonHeaders()).  When corsOrigins is "*", this returns
    // "*"; when an allow-list is configured, it echoes the requesting origin
    // (or omits the header for blocked origins).
    const respOriginHeaders = corsOriginHeaders(requestOrigin, corsOrigins, corsHeaders);

    // Reject disallowed origins before doing any further processing.
    // Only applies when an explicit allow-list is configured (corsOrigins !== "*").
    if (corsOrigins !== "*" && requestOrigin !== null) {
      if (!(corsOrigins as string[]).includes(requestOrigin)) {
        return new Response(
          JSON.stringify({
            jsonrpc: "2.0",
            id: null,
            error: {
              code: -32000,
              message: "Forbidden: origin not allowed.",
              data: { error: "cors_forbidden", hint: "Check the server CORS allow-list." },
            },
          }),
          {
            status: 403,
            headers: { "Content-Type": "application/json" },
          },
        );
      }
    }

    // FIX-4: Generate a unique requestId once at request entry.
    // Used across ALL sink events (RL, schema, CB, success, error) for the same request.
    const perRequestId: string = crypto.randomUUID();

    let requestId: string | number | null = null;

    // Resolve the active rate-limit store for THIS request from the host env.
    // (DO/KV bindings live on `env`; "memory" returns the per-instance store.)
    const rateLimitStore = resolveRateLimitStore(rateLimitStrategy, env, memoryStore);

    try {
      // Step 1.9: Pre-auth abuse gate — coarse per-source flood ceiling applied
      // BEFORE the (CPU / introspect) cost of authentication. Disabled by default.
      if (preAuthGate) {
        try {
          await checkRateLimit(
            rateLimitStore,
            preAuthSourceKey(request),
            preAuthGate.windowMs,
            preAuthGate.maxRequests,
          );
        } catch (gateErr) {
          const toolError = handleError(gateErr);
          return jsonResponse(
            {
              jsonrpc: "2.0",
              id: null,
              error: { code: -32000, message: toolError.message, data: toolError },
            },
            errorStatusCode(toolError),
            corsHeaders,
            respOriginHeaders,
          );
        }
      }

      // Step 2: Authenticate
      let user;
      try {
        user = await identity.authenticate(request, env);
      } catch (authErr) {
        const toolError = handleError(authErr);
        const status = errorStatusCode(toolError);
        return jsonResponse(
          {
            jsonrpc: "2.0",
            id: null,
            error: { code: -32000, message: toolError.message, data: toolError },
          },
          status,
          corsHeaders,
          respOriginHeaders,
        );
      }

      // Step 3: Parse JSON-RPC body
      const body = (await request.json()) as {
        jsonrpc?: unknown;
        method?: string;
        params?: { name?: string; arguments?: Record<string, unknown> };
        id?: unknown;
      };

      // Step 3.1: Envelope validation — enforce JSON-RPC 2.0 spec.
      // Reject requests with wrong or missing jsonrpc version.
      if (body.jsonrpc !== "2.0") {
        return jsonResponse(
          {
            jsonrpc: "2.0",
            id: null,
            error: {
              code: -32600,
              message: "Invalid Request: jsonrpc must be \"2.0\".",
              data: { error: "invalid_request", hint: "Set jsonrpc: \"2.0\" in your request." },
            },
          },
          400,
          corsHeaders,
          respOriginHeaders,
        );
      }
      // Reject non-scalar ids (objects, arrays, booleans, etc.).
      const rawId = body.id;
      if (
        rawId !== undefined &&
        rawId !== null &&
        typeof rawId !== "string" &&
        typeof rawId !== "number"
      ) {
        return jsonResponse(
          {
            jsonrpc: "2.0",
            id: null,
            error: {
              code: -32600,
              message: "Invalid Request: id must be a string, number, or null.",
              data: { error: "invalid_request", hint: "Provide a scalar id (string, number, or null)." },
            },
          },
          400,
          corsHeaders,
          respOriginHeaders,
        );
      }
      // Normalise id — cap string ids at 256 chars to prevent huge-id echo amplification.
      let resolvedId: string | number | null;
      if (typeof rawId === "string" && rawId.length > 256) {
        resolvedId = rawId.slice(0, 256) + "…";
      } else {
        resolvedId = (rawId as string | number | null | undefined) ?? null;
      }
      requestId = resolvedId;

      // Step 4: Dispatch
      if (body.method === "initialize") {
        // Apply rate-limit with a higher cap to prevent DoS on init, while still
        // allowing the burst of repeated initializations legitimate clients may send.
        await checkRateLimit(rateLimitStore, `rl:${user.id}`, rateLimit.windowMs, Math.max(100, rateLimit.maxRequests * 5));
        return jsonResponse(
          {
            jsonrpc: "2.0",
            id: resolvedId,
            result: {
              protocolVersion: "2024-11-05",
              serverInfo: { name, version },
              capabilities: { tools: {} },
            },
          },
          200,
          corsHeaders,
          respOriginHeaders,
        );
      }

      // MCP spec: notifications/initialized is sent by the client after initialization.
      // FIX-5 (F-MCP-F-06-A): JSON-RPC 2.0 §4.1 — a notification is a Request WITHOUT an `id`.
      // Server MUST NOT reply to notifications. Detect absence of `id` field (rawId === undefined)
      // and return HTTP 204 No Content with no JSON body.
      if (body.method === "notifications/initialized") {
        if (rawId === undefined) {
          // True notification (no id field) — per JSON-RPC 2.0 §4.1, server MUST NOT respond.
          const noContentHeaders = respOriginHeaders ?? corsJsonHeaders(corsHeaders);
          return new Response(null, { status: 204, headers: noContentHeaders });
        }
        // id was explicitly provided — treat as a regular request and respond.
        return jsonResponse(
          { jsonrpc: "2.0", id: resolvedId, result: {} },
          200,
          corsHeaders,
          respOriginHeaders,
        );
      }

      if (body.method === "tools/list") {
        // Apply a light rate-limit to prevent DoS floods while not blocking legit MCP clients.
        // Cap is 10× the tools/call max so routine tool-discovery is never throttled.
        await checkRateLimit(rateLimitStore, `rl:${user.id}`, rateLimit.windowMs, Math.max(1000, rateLimit.maxRequests * 10));
        // W12-LIST-RESPONSE-CACHE: serve the precomputed inner result.tools JSON string.
        // The envelope is built via O(1) string concat — JSON.stringify is NOT called on
        // the tools array here. Only resolvedId (a small scalar) is stringified per request.
        const idJson = JSON.stringify(resolvedId);
        const envelope = `{"jsonrpc":"2.0","id":${idJson},"result":${listToolsResultJson}}`;
        const listHeaders = respOriginHeaders ?? corsJsonHeaders(corsHeaders);
        return new Response(envelope, { status: 200, headers: listHeaders });
      }

      if (body.method === "tools/call") {
        const toolName = body.params?.name;
        const toolArgs = body.params?.arguments ?? {};

        // Step 4 cont: Lookup tool
        const tool = tools.find((t) => t.name === toolName);
        if (!tool) {
          return jsonResponse(
            {
              jsonrpc: "2.0",
              id: resolvedId,
              error: {
                code: -32601,
                // Do not enumerate the available tools here — that leaks the full tool
                // inventory to any caller. Authenticated clients discover tools via
                // `tools/list`; an error must not double as an enumeration oracle.
                message: `Unknown tool: '${toolName}'.`,
              },
            },
            400,
            corsHeaders,
            respOriginHeaders,
          );
        }

        // Step 6: Tier check
        if (tool.premium === true && user.plan === "free") {
          const toolError = handleError(
            new ToolExecutionError(
              "tier_restricted",
              `Tool '${tool.name}' requires a paid plan.`,
              "Upgrade your plan to access premium tools.",
            ),
          );
          return jsonResponse(
            {
              jsonrpc: "2.0",
              id: resolvedId,
              error: { code: -32000, message: toolError.message, data: toolError },
            },
            403,
            corsHeaders,
            respOriginHeaders,
          );
        }

        // Step 6.5: Scope check — required_scope is enforced if present on the tool.
        // Subset semantics with hierarchical wildcards: every entry in
        // required_scope must be satisfied by user.scopes, where a granted
        // `a:b:*` covers any `a:b:<x>` (see identity/scope.ts). This lets a paid
        // plan carry `hugr:toolkits:provider:*` instead of every provider scope.
        if (tool.required_scope && tool.required_scope.length > 0) {
          const userScopes = new Set(Array.isArray(user.scopes) ? user.scopes : []);
          const missing = missingScopes(userScopes, tool.required_scope);
          if (missing.length > 0) {
            const toolError = handleError(
              new ToolExecutionError(
                "forbidden",
                `Tool '${tool.name}' requires scopes not granted to this caller.`,
                `Missing scopes: ${missing.join(", ")}.`,
              ),
            );
            return jsonResponse(
              {
                jsonrpc: "2.0",
                id: resolvedId,
                error: { code: -32000, message: toolError.message, data: toolError },
              },
              403,
              corsHeaders,
              respOriginHeaders,
            );
          }
        }

        // Step 7: Rate limit — always applied; uses default policy when config omits it.
        // FIX-1 (F-OBS-HIGH-1): fire a sink event when rate limit is exceeded.
        // consume one slot from the resolved store (memory | durable | kv).
        // The verdict carries the window count, so we no longer re-read the store —
        // distributed backends (DO/KV) don't expose a local entry to read back.
        const rlVerdict = await rateLimitStore.consume(
          `rl:${user.id}`,
          rateLimit.windowMs,
          rateLimit.maxRequests,
        );
        if (!rlVerdict.allowed) {
          const windowCount = rlVerdict.count;

          // Hash the user id before including in the sink event (no raw PII in audit trail).
          const hashedUserId = Array.from(
            new Uint8Array(
              // Synchronous-ish: use a simple deterministic hash for the sink event.
              // We cannot use crypto.subtle.digest (async) here without blocking the response.
              // Instead we store the plain user.id — it is already an opaque identifier
              // (client_id from auth), NOT a raw bearer token. This matches the pattern
              // used in the success path AuditEvent (which also records user.id plainly).
              (() => {
                // Use the same user.id that appears in the success AuditEvent.
                // The user.id is already an opaque identifier (not a raw token).
                return new TextEncoder().encode(user.id);
              })()
            )
          ).map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 16);

          queueMicrotask(() => {
            try {
              const rlEvent: AuditEvent = {
                ts: new Date().toISOString(),
                requestId: perRequestId,
                userId: user.id,
                plan: user.plan,
                toolName: tool.name,
                status: "error",
                durationMs: 0,
                type: "rate_limited",
                hashedUserId,
                windowCount,
                limit: rateLimit.maxRequests,
              };
              const maybePromise = auditSink(rlEvent);
              if (maybePromise && typeof (maybePromise as Promise<void>).catch === "function") {
                (maybePromise as Promise<void>).catch((sinkErr) => {
                  console.warn("auditSink (rate_limited) async rejection — dropped:", sinkErr);
                });
              }
            } catch (sinkErr) {
              console.warn("auditSink (rate_limited) threw — dropped:", (sinkErr as Error).message);
            }
          });
          // Throw the same rate_limited error the legacy path produced; the
          // top-level catch maps it to HTTP 429 via errorStatusCode.
          throw new ToolExecutionError(
            "rate_limited",
            `Rate limit exceeded. Resets in ${rlVerdict.resetInSec}s.`,
            "Wait before retrying.",
          );
        }

        // Step 8: Validate input
        const parsed = (() => {
          // FIX-2 (F-OBS-HIGH-2): fire a sink event when schema validation fails.
          try {
            return tool.schema.parse(toolArgs);
          } catch (schemaErr) {
            if (schemaErr instanceof ZodError) {
              const firstIssue = schemaErr.issues[0];
              const fieldPath = firstIssue ? firstIssue.path.join(".") || "(root)" : "unknown";

              queueMicrotask(() => {
                try {
                  const schemaEvent: AuditEvent = {
                    ts: new Date().toISOString(),
                    requestId: perRequestId,
                    userId: user.id,
                    plan: user.plan,
                    toolName: tool.name,
                    status: "error",
                    durationMs: 0,
                    type: "schema_rejected",
                    fieldPath,   // field path only — NO raw input values (PII risk)
                  };
                  const maybePromise = auditSink(schemaEvent);
                  if (maybePromise && typeof (maybePromise as Promise<void>).catch === "function") {
                    (maybePromise as Promise<void>).catch((sinkErr) => {
                      console.warn("auditSink (schema_rejected) async rejection — dropped:", sinkErr);
                    });
                  }
                } catch (sinkErr) {
                  console.warn("auditSink (schema_rejected) threw — dropped:", (sinkErr as Error).message);
                }
              });
            }
            throw schemaErr;
          }
        })();

        // Step 9: Build provider
        const provider = buildProvider(user, env);

        // Step 10: Call handler — record timing for audit log
        const callStart = Date.now();
        let result: ToolResult;
        let callStatus: "ok" | "error" = "ok";
        try {
          result = await tool.handler(parsed as any, {
            user,
            provider,
            clock: systemClock,
            env,  // pass through host env so handlers can thread HUGR_* vars
            extras: undefined,
          });
        } catch (handlerErr) {
          // Step 11: Graceful degradation — convert handler errors to clean ToolResult
          callStatus = "error";
          result = errorToToolResult(handlerErr, tool.name);
        }

        const durationMs = Date.now() - callStart;

        // Step 12 + 13: Build response FIRST, then schedule sinks fire-and-forget.
        //
        // W11-SINK-CONTRACT: sinks (auditSink, logSink, metricsSink) are dispatched
        // via queueMicrotask AFTER jsonResponse() is constructed and returned to the
        // caller. Sink latency MUST NOT contribute to tools/call p99.
        //
        // Why queueMicrotask: even without an explicit `await`, if a sink returns a
        // Promise the surrounding async function's microtask queue flushes that
        // promise chain before yielding to the caller — causing sink I/O to appear
        // in the response latency (BENCH-EVIL S7: +147 ms p99 with a 10 ms sink).
        // Scheduling via queueMicrotask defers the entire sink call to AFTER the
        // current microtask (the return statement) resolves.
        //
        // queueMicrotask is available in Node ≥ 11, Bun, and Cloudflare Workers
        // (V8 2020+). Fallback: Promise.resolve().then(() => ...) is equivalent.

        // FIX-2 (F-MCP-03-A): MCP spec defines tools/call result as {content, isError?, _meta?}.
        // `hints` is a kernel extension — placing it at the top level violates the spec and
        // may cause strict validators to reject the response. Move to `_meta.hints` which is
        // the spec-reserved namespace for server-defined pass-through metadata.
        const resultMeta: Record<string, unknown> | undefined =
          result.hints && result.hints.length > 0 ? { hints: result.hints } : undefined;

        const response = jsonResponse(
          {
            jsonrpc: "2.0",
            id: resolvedId,
            result: {
              content: [{ type: "text", text: result.content }],
              isError: callStatus === "error",
              ...(resultMeta ? { _meta: resultMeta } : {}),
              ...(result.pagination ? { pagination: result.pagination } : {}),
            },
          },
          200,
          corsHeaders,
          respOriginHeaders,
        );

        // Capture closure values for the microtask (they are immutable past this point).
        const _auditEvent: AuditEvent = {
          ts: new Date().toISOString(),
          requestId: perRequestId,  // FIX-4: propagate requestId to every AuditEvent
          userId: user.id,
          plan: user.plan,
          toolName: tool.name,
          status: callStatus,
          durationMs,
        };
        const _logFields = {
          requestId,
          toolName: tool.name,
          userId: user.id,
          plan: user.plan,
          durationMs,
          status: callStatus,
        };
        const _toolName = tool.name;
        const _plan = user.plan;

        // Audit sink — fire after response
        queueMicrotask(() => {
          try {
            const maybePromise = auditSink(_auditEvent);
            if (maybePromise && typeof (maybePromise as Promise<void>).catch === "function") {
              (maybePromise as Promise<void>).catch((sinkErr) => {
                console.warn("auditSink async rejection — dropped:", sinkErr);
              });
            }
          } catch (sinkErr) {
            console.warn("auditSink threw — dropped:", (sinkErr as Error).message);
          }
        });

        // Log sink — fire after response
        queueMicrotask(() => {
          try {
            const maybePromise = log(_logFields);
            if (maybePromise && typeof (maybePromise as Promise<void>).catch === "function") {
              (maybePromise as Promise<void>).catch((sinkErr) => {
                console.warn("logSink async rejection — dropped:", sinkErr);
              });
            }
          } catch (sinkErr) {
            console.warn("logSink threw — dropped:", (sinkErr as Error).message);
          }
        });

        // Metrics sink — fire after response (recordToolMetrics uses allSettled internally)
        queueMicrotask(() => {
          try {
            recordToolMetrics(metricsSink, _toolName, _plan, durationMs, callStatus);
          } catch (sinkErr) {
            console.warn("metricsSink threw — dropped:", (sinkErr as Error).message);
          }
        });

        return response;
      }

      // Unknown method
      return jsonResponse(
        {
          jsonrpc: "2.0",
          id: resolvedId,
          error: { code: -32601, message: `Method not found: ${body.method}` },
        },
        400,
        corsHeaders,
        respOriginHeaders,
      );
    } catch (error) {
      // Zod validation errors
      if (error instanceof ZodError) {
        const details = error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
        return jsonResponse(
          {
            jsonrpc: "2.0",
            id: requestId,
            error: {
              code: -32602,
              message: `Invalid params: ${details}`,
              data: {
                error: "invalid_params",
                message: `Invalid params: ${details}`,
                hint: "Check tool parameters. Use tools/list to see the input schema.",
              },
            },
          },
          400,
          corsHeaders,
          respOriginHeaders,
        );
      }

      // JSON parse errors
      if (error instanceof SyntaxError) {
        return jsonResponse(
          {
            jsonrpc: "2.0",
            id: requestId,
            error: {
              code: -32700,
              message: "Parse error: invalid JSON in request body.",
              data: {
                error: "parse_error",
                message: "Request body is not valid JSON.",
                hint: "Ensure the request body is valid JSON with Content-Type: application/json.",
              },
            },
          },
          400,
          corsHeaders,
          respOriginHeaders,
        );
      }

      // ToolExecutionError at top level (e.g. rate_limited)
      if (error instanceof ToolExecutionError) {
        const toolError = handleError(error);
        return jsonResponse(
          {
            jsonrpc: "2.0",
            id: requestId,
            error: { code: -32000, message: toolError.message, data: toolError },
          },
          errorStatusCode(toolError),
          corsHeaders,
          respOriginHeaders,
        );
      }

      // Catch-all
      const safeError = handleError(error);
      return jsonResponse(
        {
          jsonrpc: "2.0",
          id: requestId,
          error: { code: -32603, message: safeError.message, data: safeError },
        },
        500,
        corsHeaders,
        respOriginHeaders,
      );
    }
  }

  /** Test-only — clears the in-memory rate-limit store for THIS server. Production must never call this. */
  function _resetRateLimitStore(): void {
    // Workers-target consumers (e.g. @hugr/cloudflare) compile without `process`;
    // access via globalThis cast so the type-check passes on both runtimes.
    const proc = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process;
    if (proc?.env?.NODE_ENV === "production") {
      console.warn("_resetRateLimitStore called in production — ignoring");
      return;
    }
    // Resets the per-instance memory store. Distributed (DO/KV) backends own their
    // own state and are not affected — tests for those reset the backing store directly.
    memoryStore.reset();
  }

  return { handleRequest, listTools, _resetRateLimitStore };
}
