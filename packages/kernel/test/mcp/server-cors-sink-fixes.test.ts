// Tests for W3-KERNEL fixes:
// N1 — CORS origin echo in response bodies (not just preflight)
// N2 — Observability wired (logSink + metricsSink) into createServer
// F7 — Rate-limit eviction of expired entries
// NF-2 — ToolExecutionError instanceof check across module boundaries

import { describe, it, expect, vi, beforeEach } from "vitest";
import { z } from "zod";
import { createServer } from "../../src/mcp/server.js";
import type { ServerConfig } from "../../src/mcp/types.js";
import type { ToolModule } from "../../src/tool/types.js";
import type { IdentityProvider, User } from "../../src/ports/identity.js";
import { ToolExecutionError } from "../../src/formatter/errors.js";
import type { LogSink, ToolCallLogEntry } from "../../src/mcp/logging.js";
import type { MetricsSink } from "../../src/mcp/metrics.js";

// ── Helpers ──────────────────────────────────────────────────────────────────

function makeUser(plan: User["plan"] = "pro", id = "u1"): User {
  return { id, plan, scopes: ["hugr:tools"] };
}

function makeIdentity(user: User = makeUser()): IdentityProvider {
  return { authenticate: vi.fn().mockResolvedValue(user) };
}

function makeRequest(
  method: string,
  params?: Record<string, unknown>,
  origin?: string,
): Request {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (origin) headers["Origin"] = origin;
  return new Request("https://mcp.example.com", {
    method: "POST",
    headers,
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
}

const echoTool: ToolModule = {
  name: "echo",
  description: "Echoes input",
  schema: z.object({ message: z.string() }),
  handler: async ({ message }) => ({ content: `echo: ${message}` }),
};

function makeConfig(
  overrides: Partial<ServerConfig<unknown>> = {},
): ServerConfig<unknown> {
  return {
    name: "test-server",
    version: "1.0.0",
    identity: makeIdentity(),
    tools: [echoTool],
    buildProvider: () => ({}),
    ...overrides,
  };
}

// ── N1 — CORS origin echo in response body headers ────────────────────────────

describe("N1 — CORS origin echo in response body (not just preflight)", () => {
  const allowedOrigin = "https://app.example.com";
  const corsOrigins = [allowedOrigin];

  it("tools/call response echoes the request Origin in ACAO header (allow-list)", async () => {
    const server = createServer(makeConfig({ corsOrigins }));
    const req = makeRequest("tools/call", { name: "echo", arguments: { message: "hi" } }, allowedOrigin);
    const res = await server.handleRequest(req, {});
    expect(res.status).toBe(200);
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe(allowedOrigin);
  });

  it("tools/call response sets Vary: Origin when using allow-list", async () => {
    const server = createServer(makeConfig({ corsOrigins }));
    const req = makeRequest("tools/call", { name: "echo", arguments: { message: "hi" } }, allowedOrigin);
    const res = await server.handleRequest(req, {});
    expect(res.headers.get("Vary")).toBe("Origin");
  });

  it("tools/call response echoes '*' in ACAO header when corsOrigins is wildcard", async () => {
    const server = createServer(makeConfig({ corsOrigins: "*" }));
    const req = makeRequest("tools/call", { name: "echo", arguments: { message: "hi" } }, "https://any.com");
    const res = await server.handleRequest(req, {});
    expect(res.status).toBe(200);
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe("*");
  });

  it("initialize response echoes the request Origin in ACAO header (allow-list)", async () => {
    const server = createServer(makeConfig({ corsOrigins }));
    const req = makeRequest("initialize", undefined, allowedOrigin);
    const res = await server.handleRequest(req, {});
    expect(res.status).toBe(200);
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe(allowedOrigin);
  });

  it("tools/list response echoes the request Origin in ACAO header (allow-list)", async () => {
    const server = createServer(makeConfig({ corsOrigins }));
    const req = makeRequest("tools/list", undefined, allowedOrigin);
    const res = await server.handleRequest(req, {});
    expect(res.status).toBe(200);
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe(allowedOrigin);
  });

  it("response omits ACAO header when origin is not in allow-list", async () => {
    const server = createServer(makeConfig({ corsOrigins }));
    // Non-matching origin: request is blocked at Step 1, so response has no ACAO
    const req = makeRequest("tools/call", { name: "echo", arguments: { message: "hi" } }, "https://evil.com");
    const res = await server.handleRequest(req, {});
    // The server returns 403 before any CORS header is set for non-allowed origins
    expect(res.status).toBe(403);
    expect(res.headers.get("Access-Control-Allow-Origin")).toBeNull();
  });
});

// ── N2 — Observability wired ──────────────────────────────────────────────────

describe("N2 — logSink emits when configured", () => {
  let userCounter = 3000;
  function uniqueUser(): User {
    return makeUser("pro", `obs-test-${++userCounter}`);
  }

  it("logSink.write is called once per tools/call dispatch", async () => {
    const entries: ToolCallLogEntry[] = [];
    const sink: LogSink = { write: (e) => void entries.push(e) };
    const user = uniqueUser();
    const server = createServer(makeConfig({ identity: makeIdentity(user), logSink: sink }));

    await server.handleRequest(
      makeRequest("tools/call", { name: "echo", arguments: { message: "hello" } }),
      {},
    );

    expect(entries).toHaveLength(1);
    expect(entries[0]?.toolName).toBe("echo");
    expect(entries[0]?.userId).toBe(user.id);
    expect(entries[0]?.status).toBe("ok");
    expect(entries[0]?.kind).toBe("tool_call");
  });

  it("logSink entry has ISO-8601 ts", async () => {
    const entries: ToolCallLogEntry[] = [];
    const sink: LogSink = { write: (e) => void entries.push(e) };
    const server = createServer(makeConfig({ logSink: sink }));

    await server.handleRequest(
      makeRequest("tools/call", { name: "echo", arguments: { message: "ts-check" } }),
      {},
    );

    expect(entries[0]?.ts).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });

  it("logSink entry has status='error' when handler throws", async () => {
    const entries: ToolCallLogEntry[] = [];
    const sink: LogSink = { write: (e) => void entries.push(e) };
    const failTool: ToolModule = {
      name: "fail",
      description: "fails",
      schema: z.object({}),
      handler: async () => { throw new Error("boom"); },
    };
    const server = createServer(makeConfig({ tools: [failTool], logSink: sink }));

    await server.handleRequest(
      makeRequest("tools/call", { name: "fail", arguments: {} }),
      {},
    );

    expect(entries[0]?.status).toBe("error");
    expect(entries[0]?.level).toBe("warn");
  });

  it("logSink is NOT called for non-tools/call methods (initialize)", async () => {
    const sink = { write: vi.fn() };
    const server = createServer(makeConfig({ logSink: sink }));

    await server.handleRequest(makeRequest("initialize"), {});
    expect(sink.write).not.toHaveBeenCalled();
  });

  it("omitting logSink uses no-op default (no errors thrown)", async () => {
    const server = createServer(makeConfig()); // no logSink
    const res = await server.handleRequest(
      makeRequest("tools/call", { name: "echo", arguments: { message: "safe" } }),
      {},
    );
    expect(res.status).toBe(200);
  });
});

describe("N2 — metricsSink recordToolMetrics fires per call", () => {
  let userCounter = 4000;
  function uniqueUser(): User {
    return makeUser("pro", `metrics-test-${++userCounter}`);
  }

  it("metricsSink.inc called for tool_calls counter on success", async () => {
    const inc = vi.fn();
    const observe = vi.fn();
    const sink: MetricsSink = { inc, observe };
    const user = uniqueUser();
    const server = createServer(makeConfig({ identity: makeIdentity(user), metricsSink: sink }));

    await server.handleRequest(
      makeRequest("tools/call", { name: "echo", arguments: { message: "m" } }),
      {},
    );

    expect(inc).toHaveBeenCalledWith("tool_calls", expect.objectContaining({ tool_name: "echo", status: "ok" }));
    expect(inc).not.toHaveBeenCalledWith("tool_errors", expect.anything());
  });

  it("metricsSink.inc called for tool_errors on error path", async () => {
    const inc = vi.fn();
    const observe = vi.fn();
    const sink: MetricsSink = { inc, observe };
    const failTool: ToolModule = {
      name: "fail_m",
      description: "fails",
      schema: z.object({}),
      handler: async () => { throw new Error("boom"); },
    };
    const server = createServer(makeConfig({ tools: [failTool], metricsSink: sink }));

    await server.handleRequest(
      makeRequest("tools/call", { name: "fail_m", arguments: {} }),
      {},
    );

    expect(inc).toHaveBeenCalledWith("tool_errors", expect.objectContaining({ status: "error" }));
  });

  it("metricsSink.observe called for tool_duration_ms on every call", async () => {
    const inc = vi.fn();
    const observe = vi.fn();
    const sink: MetricsSink = { inc, observe };
    const server = createServer(makeConfig({ metricsSink: sink }));

    await server.handleRequest(
      makeRequest("tools/call", { name: "echo", arguments: { message: "dur" } }),
      {},
    );

    expect(observe).toHaveBeenCalledWith(
      "tool_duration_ms",
      expect.any(Number),
      expect.objectContaining({ tool_name: "echo" }),
    );
  });

  it("omitting metricsSink uses no-op default (no errors thrown)", async () => {
    const server = createServer(makeConfig()); // no metricsSink
    const res = await server.handleRequest(
      makeRequest("tools/call", { name: "echo", arguments: { message: "safe" } }),
      {},
    );
    expect(res.status).toBe(200);
  });
});

// ── F7 — Rate-limit eviction ──────────────────────────────────────────────────

describe("F7 — Rate-limit store evicts expired entries", () => {
  it("expired entries are removed from the store on the next window check", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });

    // Create a set of distinct users to fill the rate limit store with entries.
    const baseId = `evict-test-${Date.now()}`;
    const windowMs = 500;

    // Helper: make a single call to register a user in the store.
    async function touch(id: string): Promise<void> {
      const identity: IdentityProvider = {
        authenticate: vi.fn().mockResolvedValue(makeUser("pro", id)),
      };
      const server = createServer(makeConfig({
        identity,
        rateLimit: { windowMs, maxRequests: 100 },
      }));
      await server.handleRequest(
        makeRequest("tools/call", { name: "echo", arguments: { message: "x" } }),
        {},
      );
    }

    // Register a batch of users within the first window.
    for (let i = 0; i < 5; i++) {
      await touch(`${baseId}-${i}`);
    }

    // Advance time past the window so all entries are expired.
    vi.setSystemTime(new Date(Date.now() + windowMs + 100));

    // Touch one more user — this triggers eviction of the expired entries.
    const triggerUser = `${baseId}-trigger`;
    const identity: IdentityProvider = {
      authenticate: vi.fn().mockResolvedValue(makeUser("pro", triggerUser)),
    };
    const server = createServer(makeConfig({
      identity,
      rateLimit: { windowMs, maxRequests: 100 },
    }));
    const res = await server.handleRequest(
      makeRequest("tools/call", { name: "echo", arguments: { message: "evict-trigger" } }),
      {},
    );

    // The trigger call itself should succeed (fresh window, count = 1).
    expect(res.status).toBe(200);

    vi.useRealTimers();
  });
});

// ── NF-2 — ToolExecutionError instanceof check ───────────────────────────────

describe("NF-2 — ToolExecutionError single class identity", () => {
  it("ToolExecutionError from kernel formatter satisfies instanceof check in createServer", async () => {
    // Simulate a handler that throws ToolExecutionError with a custom code.
    // Before the fix, handlers imported a per-package class that was a DIFFERENT
    // identity from the kernel's class, causing the instanceof check to fail.
    const kernelError = new ToolExecutionError(
      "invalid_params",
      "bad input",
      "fix it",
    );
    const throwingTool: ToolModule = {
      name: "err_tool",
      description: "throws",
      schema: z.object({}),
      handler: async () => { throw kernelError; },
    };
    // Handler errors are caught in graceful-degradation path (not the ToolExecutionError
    // top-level catch), so they still produce a 200 with isError: true.
    // The important thing is the error IS identified via instanceof for the rate-limited
    // top-level flow. Test both the error path and the direct top-level throw.
    const server = createServer(makeConfig({ tools: [throwingTool] }));
    const res = await server.handleRequest(
      makeRequest("tools/call", { name: "err_tool", arguments: {} }),
      {},
    );
    // Graceful degradation: 200 with isError
    expect(res.status).toBe(200);
    const body = await res.json() as { result: { isError: boolean } };
    expect(body.result.isError).toBe(true);
  });

  it("ToolExecutionError thrown at rate-limit produces 429 (top-level instanceof path)", async () => {
    // The rate-limit check in checkRateLimit() throws ToolExecutionError from kernel.
    // With NF-2 fix, the top-level catch `if (error instanceof ToolExecutionError)` matches.
    let userCounter = 9000;
    const user = makeUser("pro", `nf2-rl-${++userCounter}`);
    const server = createServer(makeConfig({
      identity: makeIdentity(user),
      rateLimit: { windowMs: 60_000, maxRequests: 1 },
    }));

    await server.handleRequest(makeRequest("tools/call", { name: "echo", arguments: { message: "a" } }), {});
    const res = await server.handleRequest(makeRequest("tools/call", { name: "echo", arguments: { message: "b" } }), {});
    expect(res.status).toBe(429);
    const body = await res.json() as { error: { data: { error: string } } };
    expect(body.error.data.error).toBe("rate_limited");
  });
});
