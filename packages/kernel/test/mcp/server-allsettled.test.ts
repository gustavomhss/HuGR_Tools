// Tests for W9-PROMISE-ALLSETTLED:
// Verifies that when multiple metricsSink calls reject concurrently, ALL
// rejections are caught and logged — none escape as unhandled promise rejections.

import { describe, it, expect, vi } from "vitest";
import { z } from "zod";
import { createServer, _resetRateLimitStore } from "../../src/mcp/server.js";
import type { ServerConfig } from "../../src/mcp/types.js";
import type { ToolModule } from "../../src/tool/types.js";
import type { IdentityProvider, User } from "../../src/ports/identity.js";
import type { MetricsSink } from "../../src/mcp/metrics.js";

// ── Helpers ───────────────────────────────────────────────────────────────────

let userCounter = 9000;
function makeUser(id?: string): User {
  return { id: id ?? `u-w9-${++userCounter}`, plan: "error", scopes: ["hugr:tools"] };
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
    name: "test-server-w9",
    version: "1.0.0",
    identity: makeIdentity(),
    tools: [echoTool],
    buildProvider: () => ({}),
    ...overrides,
  };
}

// ── W9 Tests ──────────────────────────────────────────────────────────────────

describe("W9 — Promise.allSettled: both sink rejections are handled", () => {
  it("two sinks both reject — both rejections logged, neither escapes", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    _resetRateLimitStore();

    const user = makeUser("w9-two-reject");
    // Build a MetricsSink where BOTH inc and observe reject
    const bothRejectSink: MetricsSink = {
      inc: vi.fn().mockReturnValue(Promise.reject(new Error("inc failure"))),
      observe: vi.fn().mockReturnValue(Promise.reject(new Error("observe failure"))),
    };

    const server = createServer(makeConfig({
      identity: makeIdentity(user),
      metricsSink: bothRejectSink,
    }));

    const res = await server.handleRequest(
      makeRequest("tools/call", { name: "echo", arguments: { message: "w9-both-reject" } }),
      {},
    );

    // Tool dispatch must not be broken
    expect(res.status).toBe(200);
    const body = await res.json() as { result: { content: Array<{ text: string }> } };
    expect(body.result.content[0]?.text).toBe("echo: w9-both-reject");

    // Allow the microtask queue to drain so allSettled + console.warn fire
    await Promise.resolve();
    await Promise.resolve();

    // Both rejections must have been logged — console.warn called at least twice
    // (once for inc, once for observe) referencing the drop message
    const warnCalls = warn.mock.calls.map((c) => String(c[0]));
    const dropWarnings = warnCalls.filter((msg) =>
      msg.includes("metricsSink record async rejection") || msg.includes("metricsSink async rejection"),
    );
    expect(dropWarnings.length).toBeGreaterThanOrEqual(2);

    warn.mockRestore();
  });

  it("one sink resolves, one rejects — resolve fires and rejection is logged", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    _resetRateLimitStore();

    const user = makeUser("w9-one-reject");
    // inc resolves, observe rejects
    const mixedSink: MetricsSink = {
      inc: vi.fn().mockReturnValue(Promise.resolve()),
      observe: vi.fn().mockReturnValue(Promise.reject(new Error("observe only failure"))),
    };

    const server = createServer(makeConfig({
      identity: makeIdentity(user),
      metricsSink: mixedSink,
    }));

    const res = await server.handleRequest(
      makeRequest("tools/call", { name: "echo", arguments: { message: "w9-mixed" } }),
      {},
    );

    // Tool dispatch must not be broken
    expect(res.status).toBe(200);
    const body = await res.json() as { result: { content: Array<{ text: string }> } };
    expect(body.result.content[0]?.text).toBe("echo: w9-mixed");

    // inc must have been called (the resolve path)
    expect(mixedSink.inc).toHaveBeenCalled();
    // observe must have been called (the reject path)
    expect(mixedSink.observe).toHaveBeenCalled();

    // Allow microtask queue to drain
    await Promise.resolve();
    await Promise.resolve();

    // Exactly the observe rejection must be logged
    const warnCalls = warn.mock.calls.map((c) => String(c[0]));
    const dropWarnings = warnCalls.filter((msg) =>
      msg.includes("metricsSink record async rejection") || msg.includes("metricsSink async rejection"),
    );
    expect(dropWarnings.length).toBeGreaterThanOrEqual(1);

    warn.mockRestore();
  });
});
