import { describe, it, expect, vi, beforeEach } from "vitest";
import { z } from "zod";
import { createServer } from "../../src/mcp/server.js";
import type { ServerConfig } from "../../src/mcp/types.js";
import { DEFAULT_RATE_LIMIT_POLICY } from "../../src/mcp/types.js";
import type { AuditEvent } from "../../src/mcp/types.js";
import type { ToolModule } from "../../src/tool/types.js";
import type { IdentityProvider, User } from "../../src/ports/identity.js";
import { ToolExecutionError } from "../../src/formatter/errors.js";
import {
  resolveOrigin,
  warnIfWildcardInProduction,
  corsPreflightResponse,
  corsOriginHeaders,
} from "../../src/mcp/cors.js";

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

function makeOptions(origin?: string): Request {
  const headers: Record<string, string> = {};
  if (origin) headers["Origin"] = origin;
  return new Request("https://mcp.example.com", { method: "OPTIONS", headers });
}

const echoTool: ToolModule = {
  name: "echo",
  description: "Echoes input",
  schema: z.object({ message: z.string() }),
  handler: async ({ message }) => ({ content: `echo: ${message}` }),
};

const premiumTool: ToolModule = {
  name: "premium_op",
  description: "Premium only",
  schema: z.object({}),
  premium: true,
  handler: async () => ({ content: "premium result" }),
};

function makeConfig(
  overrides: Partial<ServerConfig<unknown>> = {},
): ServerConfig<unknown> {
  return {
    name: "test-server",
    version: "1.0.0",
    identity: makeIdentity(),
    tools: [echoTool, premiumTool],
    buildProvider: () => ({}),
    ...overrides,
  };
}

// ── Tests ─────────────────────────────────────────────────────────────────────

describe("createServer", () => {
  it("responds to CORS OPTIONS with 204", async () => {
    const server = createServer(makeConfig());
    const req = new Request("https://mcp.example.com", { method: "OPTIONS" });
    const res = await server.handleRequest(req, {});
    expect(res.status).toBe(204);
  });

  it("handles initialize method", async () => {
    const server = createServer(makeConfig());
    const req = makeRequest("initialize");
    const res = await server.handleRequest(req, {});
    expect(res.status).toBe(200);
    const body = await res.json() as { result: { serverInfo: { name: string } } };
    expect(body.result.serverInfo.name).toBe("test-server");
    expect(body.result.serverInfo).toHaveProperty("name", "test-server");
  });

  it("handles tools/list method", async () => {
    const server = createServer(makeConfig());
    const req = makeRequest("tools/list");
    const res = await server.handleRequest(req, {});
    const body = await res.json() as { result: { tools: Array<{ name: string }> } };
    const names = body.result.tools.map((t: { name: string }) => t.name);
    expect(names).toContain("echo");
    expect(names).toContain("premium_op");
  });

  it("listTools() returns all registered tools", () => {
    const server = createServer(makeConfig());
    const tools = server.listTools();
    expect(tools.length).toBe(2);
    expect(tools[0]?.name).toBe("echo");
  });

  it("calls a tool and returns content", async () => {
    const server = createServer(makeConfig());
    const req = makeRequest("tools/call", { name: "echo", arguments: { message: "hello" } });
    const res = await server.handleRequest(req, {});
    const body = await res.json() as { result: { content: Array<{ text: string }> } };
    expect(body.result.content[0]?.text).toBe("echo: hello");
  });

  it("returns -32601 for unknown tool without leaking the tool inventory", async () => {
    const server = createServer(makeConfig());
    const req = makeRequest("tools/call", { name: "no_such_tool", arguments: {} });
    const res = await server.handleRequest(req, {});
    const body = await res.json() as { error: { code: number; message: string } };
    expect(body.error.code).toBe(-32601);
    // The error must not enumerate the available tools (e.g. "echo", "premium_op").
    expect(body.error.message).not.toContain("Available");
    expect(body.error.message).not.toContain("echo");
    expect(body.error.message).not.toContain("premium_op");
  });

  it("returns 403 when free user calls premium tool", async () => {
    const server = createServer(makeConfig({ identity: makeIdentity(makeUser("free")) }));
    const req = makeRequest("tools/call", { name: "premium_op", arguments: {} });
    const res = await server.handleRequest(req, {});
    expect(res.status).toBe(403);
    const body = await res.json() as { error: { data: { error: string } } };
    expect(body.error.data.error).toBe("tier_restricted");
  });

  it("returns -32602 on invalid params (Zod validation)", async () => {
    const server = createServer(makeConfig());
    // message is required but we pass empty args
    const req = makeRequest("tools/call", { name: "echo", arguments: {} });
    const res = await server.handleRequest(req, {});
    const body = await res.json() as { error: { code: number } };
    expect(body.error.code).toBe(-32602);
  });

  it("returns -32700 on bad JSON body", async () => {
    const server = createServer(makeConfig());
    const req = new Request("https://mcp.example.com", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "not-json{{{",
    });
    const res = await server.handleRequest(req, {});
    const body = await res.json() as { error: { code: number } };
    expect(body.error.code).toBe(-32700);
  });

  it("returns 401 when auth fails", async () => {
    const badIdentity: IdentityProvider = {
      authenticate: vi.fn().mockRejectedValue(
        new ToolExecutionError("auth_missing", "no key", "add key"),
      ),
    };
    const server = createServer(makeConfig({ identity: badIdentity }));
    const req = makeRequest("tools/call", { name: "echo", arguments: { message: "hi" } });
    const res = await server.handleRequest(req, {});
    expect(res.status).toBe(401);
  });

  it("handles handler errors as graceful degradation (not 500)", async () => {
    const failingTool: ToolModule = {
      name: "fail_tool",
      description: "Always fails",
      schema: z.object({}),
      handler: async () => { throw new Error("provider down"); },
    };
    const server = createServer(makeConfig({ tools: [failingTool] }));
    const req = makeRequest("tools/call", { name: "fail_tool", arguments: {} });
    const res = await server.handleRequest(req, {});
    expect(res.status).toBe(200); // graceful degradation
    const body = await res.json() as { result: { content: Array<{ text: string }> } };
    expect(body.result.content[0]?.text).toContain("Error");
  });
});

// ── CORS allow-list tests ─────────────────────────────────────────────────────

describe("CORS — origin allow-list", () => {
  const allowedOrigin = "https://app.example.com";
  const blockedOrigin = "https://evil.com";
  const corsOrigins = [allowedOrigin, "https://staging.example.com"];

  it("OPTIONS preflight returns 204 for allowed origin", async () => {
    const server = createServer(makeConfig({ corsOrigins }));
    const req = makeOptions(allowedOrigin);
    const res = await server.handleRequest(req, {});
    expect(res.status).toBe(204);
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe(allowedOrigin);
  });

  it("OPTIONS preflight returns 403 for blocked origin", async () => {
    const server = createServer(makeConfig({ corsOrigins }));
    const req = makeOptions(blockedOrigin);
    const res = await server.handleRequest(req, {});
    expect(res.status).toBe(403);
  });

  it("OPTIONS preflight sets Vary: Origin when using allow-list", async () => {
    const server = createServer(makeConfig({ corsOrigins }));
    const req = makeOptions(allowedOrigin);
    const res = await server.handleRequest(req, {});
    expect(res.headers.get("Vary")).toBe("Origin");
  });

  it("OPTIONS preflight returns 204 with wildcard when corsOrigins is '*'", async () => {
    const server = createServer(makeConfig({ corsOrigins: "*" }));
    const req = makeOptions("https://any.com");
    const res = await server.handleRequest(req, {});
    expect(res.status).toBe(204);
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe("*");
  });

  it("OPTIONS preflight returns 204 with no origin header and wildcard config", async () => {
    const server = createServer(makeConfig({ corsOrigins: "*" }));
    const req = new Request("https://mcp.example.com", { method: "OPTIONS" });
    const res = await server.handleRequest(req, {});
    expect(res.status).toBe(204);
  });

  it("POST from blocked origin returns 403 before authentication", async () => {
    const mockIdentity = makeIdentity();
    const server = createServer(makeConfig({ corsOrigins, identity: mockIdentity }));
    const req = makeRequest("tools/call", { name: "echo", arguments: { message: "hi" } }, blockedOrigin);
    const res = await server.handleRequest(req, {});
    expect(res.status).toBe(403);
    // Auth should NOT have been called (early rejection)
    expect(mockIdentity.authenticate).not.toHaveBeenCalled();
  });

  it("POST from allowed origin proceeds normally", async () => {
    const server = createServer(makeConfig({ corsOrigins }));
    const req = makeRequest("tools/call", { name: "echo", arguments: { message: "hi" } }, allowedOrigin);
    const res = await server.handleRequest(req, {});
    expect(res.status).toBe(200);
  });

  it("POST with no Origin header is allowed even with allow-list (non-browser clients)", async () => {
    const server = createServer(makeConfig({ corsOrigins }));
    // No Origin header — standard MCP CLI / server-to-server call
    const req = makeRequest("tools/call", { name: "echo", arguments: { message: "hi" } });
    const res = await server.handleRequest(req, {});
    expect(res.status).toBe(200);
  });

  it("default corsOrigins is '*' when not configured", async () => {
    const server = createServer(makeConfig()); // no corsOrigins
    const req = makeOptions("https://anything.com");
    const res = await server.handleRequest(req, {});
    expect(res.status).toBe(204);
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe("*");
  });
});

// ── Rate limit tests ──────────────────────────────────────────────────────────

describe("rate limiting", () => {
  // Each test uses a unique user id to avoid cross-test state in the module-level store.
  let userCounter = 1000;
  function uniqueUser(plan: User["plan"] = "pro"): User {
    return makeUser(plan, `rl-test-${++userCounter}`);
  }

  it("applies custom rate limit when config.rateLimit is provided", async () => {
    const user = uniqueUser();
    const server = createServer(makeConfig({
      identity: makeIdentity(user),
      rateLimit: { windowMs: 60_000, maxRequests: 2 },
    }));

    const call = () => server.handleRequest(
      makeRequest("tools/call", { name: "echo", arguments: { message: "x" } }), {},
    );

    const r1 = await call();
    expect(r1.status).toBe(200);
    const r2 = await call();
    expect(r2.status).toBe(200);
    const r3 = await call();
    expect(r3.status).toBe(429);
  });

  it("returns 429 status and rate_limited error code on overage", async () => {
    const user = uniqueUser();
    const server = createServer(makeConfig({
      identity: makeIdentity(user),
      rateLimit: { windowMs: 60_000, maxRequests: 1 },
    }));

    await server.handleRequest(makeRequest("tools/call", { name: "echo", arguments: { message: "y" } }), {});
    const res = await server.handleRequest(makeRequest("tools/call", { name: "echo", arguments: { message: "z" } }), {});
    expect(res.status).toBe(429);
    const body = await res.json() as { error: { data: { error: string } } };
    expect(body.error.data.error).toBe("rate_limited");
  });

  it("rate limit response includes Resets in message", async () => {
    const user = uniqueUser();
    const server = createServer(makeConfig({
      identity: makeIdentity(user),
      rateLimit: { windowMs: 60_000, maxRequests: 1 },
    }));

    await server.handleRequest(makeRequest("tools/call", { name: "echo", arguments: { message: "a" } }), {});
    const res = await server.handleRequest(makeRequest("tools/call", { name: "echo", arguments: { message: "b" } }), {});
    const body = await res.json() as { error: { message: string } };
    expect(body.error.message).toMatch(/Resets in/i);
  });

  it("DEFAULT_RATE_LIMIT_POLICY is 100 req per 60s", () => {
    expect(DEFAULT_RATE_LIMIT_POLICY.maxRequests).toBe(100);
    expect(DEFAULT_RATE_LIMIT_POLICY.windowMs).toBe(60_000);
  });

  it("default rate limit is applied when config.rateLimit is absent", async () => {
    // We verify that 100 calls succeed and the 101st is rejected.
    // Use fake timers via vi.useFakeTimers to avoid actual 60s wait.
    vi.useFakeTimers({ toFake: ["Date"] });
    const startTime = Date.now();
    const user = uniqueUser();
    const server = createServer(makeConfig({ identity: makeIdentity(user) }));

    // Make 100 calls — all should succeed
    for (let i = 0; i < 100; i++) {
      const res = await server.handleRequest(
        makeRequest("tools/call", { name: "echo", arguments: { message: `msg${i}` } }), {},
      );
      expect(res.status).toBe(200);
    }

    // 101st call within the window should be rejected
    const res101 = await server.handleRequest(
      makeRequest("tools/call", { name: "echo", arguments: { message: "over" } }), {},
    );
    expect(res101.status).toBe(429);

    vi.useRealTimers();
  });

  it("rate limit window resets after windowMs elapses", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const user = uniqueUser();
    const server = createServer(makeConfig({
      identity: makeIdentity(user),
      rateLimit: { windowMs: 1_000, maxRequests: 1 },
    }));

    const call = () => server.handleRequest(
      makeRequest("tools/call", { name: "echo", arguments: { message: "t" } }), {},
    );

    const r1 = await call();
    expect(r1.status).toBe(200);

    const r2 = await call();
    expect(r2.status).toBe(429);

    // Advance time past the window
    vi.setSystemTime(new Date(Date.now() + 2_000));

    const r3 = await call();
    expect(r3.status).toBe(200);

    vi.useRealTimers();
  });

  it("rate limits are per-user (different users don't share limits)", async () => {
    const userA = uniqueUser();
    const userB = uniqueUser();
    const serverA = createServer(makeConfig({
      identity: makeIdentity(userA),
      rateLimit: { windowMs: 60_000, maxRequests: 1 },
    }));
    const serverB = createServer(makeConfig({
      identity: makeIdentity(userB),
      rateLimit: { windowMs: 60_000, maxRequests: 1 },
    }));

    const rA = await serverA.handleRequest(
      makeRequest("tools/call", { name: "echo", arguments: { message: "a" } }), {},
    );
    expect(rA.status).toBe(200);

    // userB has a fresh window — should succeed even though userA just hit limit
    await serverA.handleRequest(makeRequest("tools/call", { name: "echo", arguments: { message: "a2" } }), {});
    const rB = await serverB.handleRequest(
      makeRequest("tools/call", { name: "echo", arguments: { message: "b" } }), {},
    );
    expect(rB.status).toBe(200);
  });
});

// ── Audit sink tests ──────────────────────────────────────────────────────────

describe("audit sink", () => {
  let userCounter = 2000;
  function uniqueUser(): User {
    return makeUser("pro", `audit-test-${++userCounter}`);
  }

  it("audit sink is invoked on successful tool call", async () => {
    const sink = vi.fn();
    const user = uniqueUser();
    const server = createServer(makeConfig({ identity: makeIdentity(user), auditSink: sink }));

    await server.handleRequest(
      makeRequest("tools/call", { name: "echo", arguments: { message: "hello" } }), {},
    );

    expect(sink).toHaveBeenCalledOnce();
    const event: AuditEvent = sink.mock.calls[0]?.[0];
    expect(event.toolName).toBe("echo");
    expect(event.userId).toBe(user.id);
    expect(event.plan).toBe("pro");
    expect(event.status).toBe("ok");
  });

  it("audit event has expected shape (ts, durationMs, status)", async () => {
    const sink = vi.fn();
    const user = uniqueUser();
    const server = createServer(makeConfig({ identity: makeIdentity(user), auditSink: sink }));

    await server.handleRequest(
      makeRequest("tools/call", { name: "echo", arguments: { message: "shape" } }), {},
    );

    const event: AuditEvent = sink.mock.calls[0]?.[0];
    expect(typeof event.ts).toBe("string");
    expect(event.ts).toMatch(/^\d{4}-\d{2}-\d{2}T/); // ISO-8601
    expect(typeof event.durationMs).toBe("number");
    expect(event.durationMs).toBeGreaterThanOrEqual(0);
  });

  it("audit sink receives status='error' when handler throws", async () => {
    const sink = vi.fn();
    const user = uniqueUser();
    const failingTool: ToolModule = {
      name: "fail_audit",
      description: "fails",
      schema: z.object({}),
      handler: async () => { throw new Error("boom"); },
    };
    const server = createServer(makeConfig({
      tools: [failingTool],
      identity: makeIdentity(user),
      auditSink: sink,
    }));

    await server.handleRequest(
      makeRequest("tools/call", { name: "fail_audit", arguments: {} }), {},
    );

    expect(sink).toHaveBeenCalledOnce();
    const event: AuditEvent = sink.mock.calls[0]?.[0];
    expect(event.status).toBe("error");
    expect(event.toolName).toBe("fail_audit");
  });

  it("audit sink is NOT called for non-tool-call methods (initialize)", async () => {
    const sink = vi.fn();
    const server = createServer(makeConfig({ auditSink: sink }));

    await server.handleRequest(makeRequest("initialize"), {});
    expect(sink).not.toHaveBeenCalled();
  });

  it("audit sink is NOT called for CORS preflight OPTIONS", async () => {
    const sink = vi.fn();
    const server = createServer(makeConfig({ auditSink: sink }));

    await server.handleRequest(makeOptions(), {});
    expect(sink).not.toHaveBeenCalled();
  });

  it("audit sink is NOT called when auth fails", async () => {
    const sink = vi.fn();
    const badIdentity: IdentityProvider = {
      authenticate: vi.fn().mockRejectedValue(
        new ToolExecutionError("auth_missing", "no key", "add key"),
      ),
    };
    const server = createServer(makeConfig({ identity: badIdentity, auditSink: sink }));

    await server.handleRequest(
      makeRequest("tools/call", { name: "echo", arguments: { message: "hi" } }), {},
    );
    expect(sink).not.toHaveBeenCalled();
  });

  it("omitting auditSink uses no-op default (no errors thrown)", async () => {
    const server = createServer(makeConfig()); // no auditSink
    const res = await server.handleRequest(
      makeRequest("tools/call", { name: "echo", arguments: { message: "safe" } }), {},
    );
    expect(res.status).toBe(200);
  });

  it("audit sink receives plan from authenticated user", async () => {
    const sink = vi.fn();
    const freeUser = makeUser("free", `audit-free-${Date.now()}`);
    // Use a non-premium tool so plan check passes
    const server = createServer(makeConfig({
      tools: [echoTool],
      identity: makeIdentity(freeUser),
      auditSink: sink,
    }));

    await server.handleRequest(
      makeRequest("tools/call", { name: "echo", arguments: { message: "hello" } }), {},
    );

    const event: AuditEvent = sink.mock.calls[0]?.[0];
    expect(event.plan).toBe("free");
  });
});

// ── cors.ts unit tests ────────────────────────────────────────────────────────

describe("resolveOrigin", () => {
  it("returns '*' when corsOrigins is '*'", () => {
    expect(resolveOrigin("https://any.com", "*")).toBe("*");
    expect(resolveOrigin(null, "*")).toBe("*");
  });

  it("returns the origin when it is in the allow-list", () => {
    const list = ["https://a.com", "https://b.com"];
    expect(resolveOrigin("https://a.com", list)).toBe("https://a.com");
    expect(resolveOrigin("https://b.com", list)).toBe("https://b.com");
  });

  it("returns null when origin is not in the allow-list", () => {
    expect(resolveOrigin("https://evil.com", ["https://safe.com"])).toBeNull();
  });

  it("returns null when requestOrigin is null with an allow-list", () => {
    // No Origin header + explicit list → null (handled as no-browser origin, see server.ts)
    expect(resolveOrigin(null, ["https://safe.com"])).toBeNull();
  });
});

describe("warnIfWildcardInProduction", () => {
  it("emits console.warn when '*' and isProduction=true", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    warnIfWildcardInProduction("*", true);
    expect(warn).toHaveBeenCalledOnce();
    expect(warn.mock.calls[0]?.[0]).toContain("WARNING");
    warn.mockRestore();
  });

  it("does NOT warn when corsOrigins is an array", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    warnIfWildcardInProduction(["https://app.com"], true);
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });

  it("does NOT warn when isProduction=false", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    warnIfWildcardInProduction("*", false);
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });
});

describe("corsPreflightResponse", () => {
  it("returns 204 with explicit origin for allowed list member", () => {
    const res = corsPreflightResponse("https://app.com", ["https://app.com"]);
    expect(res.status).toBe(204);
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe("https://app.com");
  });

  it("returns 403 for non-listed origin", () => {
    const res = corsPreflightResponse("https://bad.com", ["https://app.com"]);
    expect(res.status).toBe(403);
  });

  it("returns 204 with '*' for wildcard config", () => {
    const res = corsPreflightResponse("https://any.com", "*");
    expect(res.status).toBe(204);
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe("*");
  });

  it("sets Vary: Origin for allow-list responses", () => {
    const res = corsPreflightResponse("https://app.com", ["https://app.com"]);
    expect(res.headers.get("Vary")).toBe("Origin");
  });

  it("does not set Vary for wildcard responses", () => {
    const res = corsPreflightResponse("https://any.com", "*");
    expect(res.headers.get("Vary")).toBeNull();
  });
});

describe("corsOriginHeaders", () => {
  it("includes Allow-Origin when origin is in allow-list", () => {
    const h = corsOriginHeaders("https://app.com", ["https://app.com"]);
    expect(h["Access-Control-Allow-Origin"]).toBe("https://app.com");
    expect(h["Content-Type"]).toBe("application/json");
  });

  it("omits CORS headers when origin not in allow-list", () => {
    const h = corsOriginHeaders("https://evil.com", ["https://app.com"]);
    expect(h["Access-Control-Allow-Origin"]).toBeUndefined();
    expect(h["Content-Type"]).toBe("application/json"); // always present
  });

  it("sets Vary: Origin for allow-list responses", () => {
    const h = corsOriginHeaders("https://app.com", ["https://app.com"]);
    expect(h["Vary"]).toBe("Origin");
  });

  it("returns '*' and no Vary for wildcard config", () => {
    const h = corsOriginHeaders("https://any.com", "*");
    expect(h["Access-Control-Allow-Origin"]).toBe("*");
    expect(h["Vary"]).toBeUndefined();
  });
});

// ── types.ts — DEFAULT_RATE_LIMIT_POLICY export ───────────────────────────────

describe("DEFAULT_RATE_LIMIT_POLICY", () => {
  it("is exported and has the correct shape", () => {
    expect(DEFAULT_RATE_LIMIT_POLICY).toEqual({ windowMs: 60_000, maxRequests: 100 });
  });
});
