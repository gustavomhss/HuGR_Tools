// Tests for W4-KERNEL fixes:
// NF-R3-1 — sink try/catch: throwing sinks must not break tool dispatch
// NF-R3-3 — errorStatusCode: auth_expired returns 401
// R2 N5   — $schema stripped from tools/list inputSchema
// R2 N7   — notifications/initialized handled; initialize is rate-limited
// R3 N5   — _resetRateLimitStore clears state

import { describe, it, expect, vi, beforeEach } from "vitest";
import { z } from "zod";
import { createServer, _resetRateLimitStore } from "../../src/mcp/server.js";
import type { ServerConfig } from "../../src/mcp/types.js";
import type { ToolModule } from "../../src/tool/types.js";
import type { IdentityProvider, User } from "../../src/ports/identity.js";
import { ToolExecutionError } from "../../src/formatter/errors.js";
import { errorStatusCode } from "../../src/mcp/jsonrpc.js";
import type { LogSink, ToolCallLogEntry } from "../../src/mcp/logging.js";
import type { MetricsSink } from "../../src/mcp/metrics.js";

// ── Helpers ──────────────────────────────────────────────────────────────────

function makeUser(plan: User["plan"] = "pro", id = "u-w4"): User {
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

// ── NF-R3-1 — Sink try/catch ──────────────────────────────────────────────────

describe("NF-R3-1 — throwing sinks do not break tool dispatch", () => {
  let userCounter = 7000;
  function uniqueUser(): User {
    return makeUser("pro", `w4-sink-${++userCounter}`);
  }

  it("auditSink throwing does not break tool dispatch — result is still 200", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const throwingSink = vi.fn().mockImplementation(() => {
      throw new Error("audit sink exploded");
    });
    const user = uniqueUser();
    const server = createServer(makeConfig({
      identity: makeIdentity(user),
      auditSink: throwingSink,
    }));

    const res = await server.handleRequest(
      makeRequest("tools/call", { name: "echo", arguments: { message: "hello" } }),
      {},
    );

    expect(res.status).toBe(200);
    const body = await res.json() as { result: { content: Array<{ text: string }> } };
    expect(body.result.content[0]?.text).toBe("echo: hello");
    expect(throwingSink).toHaveBeenCalledOnce();
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining("auditSink threw"),
      expect.stringContaining("audit sink exploded"),
    );
    warn.mockRestore();
  });

  it("logSink throwing does not break tool dispatch — result is still 200", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const throwingLogSink: LogSink = {
      write: vi.fn().mockImplementation(() => {
        throw new Error("log sink exploded");
      }),
    };
    const user = uniqueUser();
    const server = createServer(makeConfig({
      identity: makeIdentity(user),
      logSink: throwingLogSink,
    }));

    const res = await server.handleRequest(
      makeRequest("tools/call", { name: "echo", arguments: { message: "hello" } }),
      {},
    );

    expect(res.status).toBe(200);
    const body = await res.json() as { result: { content: Array<{ text: string }> } };
    expect(body.result.content[0]?.text).toBe("echo: hello");
    expect(throwingLogSink.write).toHaveBeenCalledOnce();
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining("logSink threw"),
      expect.stringContaining("log sink exploded"),
    );
    warn.mockRestore();
  });

  it("metricsSink throwing does not break tool dispatch — result is still 200", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const throwingMetricsSink: MetricsSink = {
      inc: vi.fn().mockImplementation(() => {
        throw new Error("metrics sink exploded");
      }),
      observe: vi.fn(),
    };
    const user = uniqueUser();
    const server = createServer(makeConfig({
      identity: makeIdentity(user),
      metricsSink: throwingMetricsSink,
    }));

    const res = await server.handleRequest(
      makeRequest("tools/call", { name: "echo", arguments: { message: "hello" } }),
      {},
    );

    expect(res.status).toBe(200);
    const body = await res.json() as { result: { content: Array<{ text: string }> } };
    expect(body.result.content[0]?.text).toBe("echo: hello");
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining("metricsSink threw"),
      expect.stringContaining("metrics sink exploded"),
    );
    warn.mockRestore();
  });
});

// ── NF-R3-3 — errorStatusCode auth_expired ───────────────────────────────────

describe("NF-R3-3 — errorStatusCode maps auth_expired to 401", () => {
  it("auth_expired error returns 401", () => {
    const err = { error: "auth_expired" as const, message: "Token expired", hint: "Re-authenticate." };
    expect(errorStatusCode(err)).toBe(401);
  });

  it("full mapping: auth_missing → 401", () => {
    expect(errorStatusCode({ error: "auth_missing" as const, message: "", hint: "" })).toBe(401);
  });

  it("full mapping: auth_invalid → 401", () => {
    expect(errorStatusCode({ error: "auth_invalid" as const, message: "", hint: "" })).toBe(401);
  });

  it("full mapping: auth_failed → 401", () => {
    expect(errorStatusCode({ error: "auth_failed" as const, message: "", hint: "" })).toBe(401);
  });

  it("full mapping: forbidden → 403", () => {
    expect(errorStatusCode({ error: "forbidden" as const, message: "", hint: "" })).toBe(403);
  });

  it("full mapping: tier_restricted → 403", () => {
    expect(errorStatusCode({ error: "tier_restricted" as const, message: "", hint: "" })).toBe(403);
  });

  it("full mapping: rate_limited → 429", () => {
    expect(errorStatusCode({ error: "rate_limited" as const, message: "", hint: "" })).toBe(429);
  });

  it("full mapping: invalid_params → 400", () => {
    expect(errorStatusCode({ error: "invalid_params" as const, message: "", hint: "" })).toBe(400);
  });

  it("full mapping: not_found → 404", () => {
    expect(errorStatusCode({ error: "not_found" as const, message: "", hint: "" })).toBe(404);
  });

  it("full mapping: unknown code defaults to 500 (not 400)", () => {
    expect(errorStatusCode({ error: "unknown_internal_error" as any, message: "", hint: "" })).toBe(500);
  });

  it("auth_expired propagates through server: returns 401 HTTP status", async () => {
    const expiredIdentity: IdentityProvider = {
      authenticate: vi.fn().mockRejectedValue(
        new ToolExecutionError("auth_expired", "Token has expired.", "Re-authenticate."),
      ),
    };
    const server = createServer(makeConfig({ identity: expiredIdentity }));
    const res = await server.handleRequest(
      makeRequest("tools/call", { name: "echo", arguments: { message: "hi" } }),
      {},
    );
    expect(res.status).toBe(401);
    const body = await res.json() as { error: { data: { error: string } } };
    expect(body.error.data.error).toBe("auth_expired");
  });
});

// ── R2 N5 — $schema stripped from tools/list ─────────────────────────────────

describe("R2 N5 — tools/list inputSchema does not include $schema field", () => {
  it("tools/list response inputSchema does not include $schema field", async () => {
    const server = createServer(makeConfig());
    const res = await server.handleRequest(makeRequest("tools/list"), {});
    expect(res.status).toBe(200);
    const body = await res.json() as { result: { tools: Array<{ name: string; inputSchema: Record<string, unknown> }> } };
    const tool = body.result.tools.find((t) => t.name === "echo");
    expect(tool).toBeDefined();
    expect(tool!.inputSchema).not.toHaveProperty("$schema");
  });

  it("listTools() inputSchema does not include $schema field", () => {
    const server = createServer(makeConfig());
    const tools = server.listTools();
    const echo = tools.find((t) => t.name === "echo");
    expect(echo).toBeDefined();
    expect((echo!.inputSchema as Record<string, unknown>)["$schema"]).toBeUndefined();
  });
});

// ── R2 N7 — notifications/initialized handled ────────────────────────────────

describe("R2 N7 — MCP protocol: notifications/initialized", () => {
  it("notifications/initialized returns 200 with empty result", async () => {
    const server = createServer(makeConfig());
    const res = await server.handleRequest(
      makeRequest("notifications/initialized"),
      {},
    );
    expect(res.status).toBe(200);
    const body = await res.json() as { jsonrpc: string; result: Record<string, unknown> };
    expect(body.jsonrpc).toBe("2.0");
    expect(body.result).toEqual({});
  });
});

// ── R2 N7 — initialize is rate-limited ───────────────────────────────────────

describe("R2 N7 — initialize is rate-limited with higher cap", () => {
  beforeEach(() => {
    _resetRateLimitStore();
  });

  it("initialize is rate-limited (higher cap allows many initializations before rejection)", async () => {
    // rateLimit.maxRequests = 1, but init cap is Math.max(100, 1*5) = 100
    // So 100 inits should succeed, but 101st should be rejected.
    vi.useFakeTimers({ toFake: ["Date"] });
    const user = makeUser("pro", "w4-init-rl-user");
    const server = createServer(makeConfig({
      identity: makeIdentity(user),
      rateLimit: { windowMs: 60_000, maxRequests: 1 },
    }));

    // 100 initialize calls should succeed (higher cap = Math.max(100, 1*5) = 100)
    for (let i = 0; i < 100; i++) {
      const res = await server.handleRequest(makeRequest("initialize"), {});
      expect(res.status).toBe(200);
    }

    // 101st initialize should be rate-limited
    const overflow = await server.handleRequest(makeRequest("initialize"), {});
    expect(overflow.status).toBe(429);

    vi.useRealTimers();
  });
});

// ── R3 N5 — _resetRateLimitStore ─────────────────────────────────────────────

describe("R3 N5 — _resetRateLimitStore clears state", () => {
  it("_resetRateLimitStore clears accumulated rate-limit state between tests", async () => {
    const user = makeUser("pro", "w4-reset-user");
    const server = createServer(makeConfig({
      identity: makeIdentity(user),
      rateLimit: { windowMs: 60_000, maxRequests: 1 },
    }));

    // Exhaust the limit
    await server.handleRequest(makeRequest("tools/call", { name: "echo", arguments: { message: "a" } }), {});
    const rateLimited = await server.handleRequest(makeRequest("tools/call", { name: "echo", arguments: { message: "b" } }), {});
    expect(rateLimited.status).toBe(429);

    // Reset and confirm the user can call again
    _resetRateLimitStore();

    const afterReset = await server.handleRequest(makeRequest("tools/call", { name: "echo", arguments: { message: "c" } }), {});
    expect(afterReset.status).toBe(200);
  });
});
