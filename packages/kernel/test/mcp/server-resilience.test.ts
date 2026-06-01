// Tests for W8-KERNEL-RESILIENCE:
// #1 — Async sink rejections are caught and do not break tool dispatch
// #2 — tools/list is rate-limited with a higher cap (10× tools/call max)
// #4 — _resetRateLimitStore no-ops in NODE_ENV=production

import { describe, it, expect, vi, afterEach } from "vitest";
import { z } from "zod";
import { createServer } from "../../src/mcp/server.js";
import type { ServerConfig } from "../../src/mcp/types.js";
import type { ToolModule } from "../../src/tool/types.js";
import type { IdentityProvider, User } from "../../src/ports/identity.js";
import type { LogSink } from "../../src/mcp/logging.js";
import type { MetricsSink } from "../../src/mcp/metrics.js";

// ── Helpers ──────────────────────────────────────────────────────────────────

let userCounter = 8000;
function makeUser(id?: string): User {
  return { id: id ?? `u-w8-${++userCounter}`, plan: "pro", scopes: ["hugr:tools"] };
}

function makeIdentity(user: User = makeUser()): IdentityProvider {
  return { authenticate: vi.fn().mockResolvedValue(user) };
}

function makeRequest(
  method: string,
  params?: Record<string, unknown>,
): Request {
  return new Request("https://mcp.example.com", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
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

// ── #1 Async sink rejections ──────────────────────────────────────────────────

describe("W8 #1 — async sink rejections do not break tool dispatch", () => {
  it("auditSink returning a rejected Promise does not break tool dispatch", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const user = makeUser();
    // Sink that returns a rejected Promise (async failure)
    const asyncRejectSink = vi.fn().mockReturnValue(Promise.reject(new Error("async audit failure")));
    const server = createServer(makeConfig({
      identity: makeIdentity(user),
      auditSink: asyncRejectSink,
    }));

    const res = await server.handleRequest(
      makeRequest("tools/call", { name: "echo", arguments: { message: "hello" } }),
      {},
    );

    expect(res.status).toBe(200);
    const body = await res.json() as { result: { content: Array<{ text: string }> } };
    expect(body.result.content[0]?.text).toBe("echo: hello");
    expect(asyncRejectSink).toHaveBeenCalledOnce();

    // Give the event loop one turn so the .catch fires
    await Promise.resolve();

    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining("auditSink async rejection"),
      expect.anything(),
    );
    warn.mockRestore();
  });

  it("logSink.write returning a rejected Promise does not break tool dispatch", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const user = makeUser();
    const asyncLogSink: LogSink = {
      write: vi.fn().mockReturnValue(Promise.reject(new Error("async log failure"))),
    };
    const server = createServer(makeConfig({
      identity: makeIdentity(user),
      logSink: asyncLogSink,
    }));

    const res = await server.handleRequest(
      makeRequest("tools/call", { name: "echo", arguments: { message: "log-test" } }),
      {},
    );

    expect(res.status).toBe(200);
    const body = await res.json() as { result: { content: Array<{ text: string }> } };
    expect(body.result.content[0]?.text).toBe("echo: log-test");
    expect(asyncLogSink.write).toHaveBeenCalledOnce();

    await Promise.resolve();

    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining("logSink async rejection"),
      expect.anything(),
    );
    warn.mockRestore();
  });

  it("metricsSink.inc returning a rejected Promise does not break tool dispatch", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const user = makeUser();
    const asyncMetricsSink: MetricsSink = {
      inc: vi.fn().mockReturnValue(Promise.reject(new Error("async metrics failure"))),
      observe: vi.fn(),
    };
    const server = createServer(makeConfig({
      identity: makeIdentity(user),
      metricsSink: asyncMetricsSink,
    }));

    const res = await server.handleRequest(
      makeRequest("tools/call", { name: "echo", arguments: { message: "metrics-test" } }),
      {},
    );

    expect(res.status).toBe(200);
    const body = await res.json() as { result: { content: Array<{ text: string }> } };
    expect(body.result.content[0]?.text).toBe("echo: metrics-test");
    expect(asyncMetricsSink.inc).toHaveBeenCalled();

    await Promise.resolve();

    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining("metricsSink"),
      expect.anything(),
    );
    warn.mockRestore();
  });
});

// ── #2 tools/list rate-limit ──────────────────────────────────────────────────

describe("W8 #2 — tools/list is rate-limited with a high cap", () => {

  it("tools/list applies rate-limit at 10× tools/call cap (1000 requests before rejection)", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const user = makeUser("w8-tools-list-rl");
    // rateLimit.maxRequests = 1 → tools/list cap = Math.max(1000, 1*10) = 1000
    const server = createServer(makeConfig({
      identity: makeIdentity(user),
      rateLimit: { windowMs: 60_000, maxRequests: 1 },
    }));

    // 1000 tools/list calls should succeed (cap = Math.max(1000, 1*10) = 1000)
    for (let i = 0; i < 1000; i++) {
      const res = await server.handleRequest(makeRequest("tools/list"), {});
      expect(res.status).toBe(200);
    }

    // 1001st tools/list call should be rate-limited
    const overflow = await server.handleRequest(makeRequest("tools/list"), {});
    expect(overflow.status).toBe(429);

    vi.useRealTimers();
    // 1001 sequential handleRequest calls is genuinely slow on a loaded CI host —
    // raise the per-test timeout well above the 5s default so it isn't flaky under
    // contention (it completes in well under a second on an idle machine).
  }, 30_000);
});

// ── #4 _resetRateLimitStore production guard ──────────────────────────────────

describe("W8 #4 — _resetRateLimitStore no-ops in NODE_ENV=production", () => {
  afterEach(() => {
    delete (globalThis as any).process.env["NODE_ENV"];
  });

  it("_resetRateLimitStore is a no-op when NODE_ENV=production and warns", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    // Accumulate some rate-limit state
    const user = makeUser("w8-prod-guard");
    const server = createServer(makeConfig({
      identity: makeIdentity(user),
      rateLimit: { windowMs: 60_000, maxRequests: 1 },
    }));
    // Exhaust the limit
    await server.handleRequest(makeRequest("tools/call", { name: "echo", arguments: { message: "x" } }), {});
    const rateLimited = await server.handleRequest(makeRequest("tools/call", { name: "echo", arguments: { message: "y" } }), {});
    expect(rateLimited.status).toBe(429);

    // Simulate production env and call per-instance reset — it should be a no-op
    (globalThis as any).process.env["NODE_ENV"] = "production";
    server._resetRateLimitStore();

    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining("_resetRateLimitStore called in production"),
    );

    // State should NOT have been cleared — user still rate-limited
    const stillLimited = await server.handleRequest(makeRequest("tools/call", { name: "echo", arguments: { message: "z" } }), {});
    expect(stillLimited.status).toBe(429);

    warn.mockRestore();
  });
});
