// Tests for W11-SINK-CONTRACT:
// Verifies that observability sinks (auditSink, logSink, metricsSink) are
// dispatched via queueMicrotask AFTER the response is returned to the caller.
// Sink latency must NOT inflate tools/call p99.

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { z } from "zod";
import { createServer, _resetRateLimitStore } from "../../src/mcp/server.js";
import type { ServerConfig } from "../../src/mcp/types.js";
import type { ToolModule } from "../../src/tool/types.js";
import type { IdentityProvider, User } from "../../src/ports/identity.js";
import type { MetricsSink } from "../../src/mcp/metrics.js";
import type { AuditEvent } from "../../src/mcp/types.js";

// ── Helpers ───────────────────────────────────────────────────────────────────

let userCounter = 11000;
function makeUser(id?: string): User {
  return { id: id ?? `u-w11-${++userCounter}`, plan: "pro", scopes: ["hugr:tools"] };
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
    name: "test-server-w11",
    version: "1.0.0",
    identity: makeIdentity(),
    tools: [echoTool],
    buildProvider: () => ({}),
    ...overrides,
  };
}

// ── W11 Tests ──────────────────────────────────────────────────────────────────

describe("W11 — Sink contract: sinks fire AFTER response is returned", () => {
  beforeEach(() => {
    _resetRateLimitStore();
  });

  it("sinks fire via queueMicrotask: response is constructed before sink callbacks execute", async () => {
    // The W11 contract: the response object is BUILT inside handleRequest BEFORE
    // any sink callback is invoked. This ensures that even if a sink does blocking
    // work, it cannot delay the response construction or the `return response` path.
    //
    // What we verify here:
    //   (a) The response is fully constructed (status 200, correct body) AND returned.
    //   (b) Sinks ARE eventually called — they're not skipped (fire-and-forget, not drop).
    //   (c) The response body matches the tool output (sink cannot corrupt the response).
    //
    // The ordering guarantee (sinks after caller sees the Response) is tested in
    // the slow-sink timing test below: if sinks blocked the response, the 50 ms
    // slow sink would inflate handleRequest wall-clock time.

    const auditEvents: AuditEvent[] = [];
    const auditSink = vi.fn((event: AuditEvent) => {
      auditEvents.push(event);
    });

    const incCalls: Array<[string, Record<string, string>]> = [];
    const metricsSink: MetricsSink = {
      inc: vi.fn((metric, labels) => { incCalls.push([metric, labels]); }),
      observe: vi.fn(),
    };

    const user = makeUser("w11-order-check");
    const server = createServer(makeConfig({
      identity: makeIdentity(user),
      auditSink,
      metricsSink,
    }));

    const res = await server.handleRequest(
      makeRequest("tools/call", { name: "echo", arguments: { message: "ordering" } }),
      {},
    );

    // Flush the microtask queue so queueMicrotask callbacks execute.
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();

    // (a) Response is correct
    expect(res.status).toBe(200);
    const body = await res.json() as { result: { content: Array<{ text: string }> } };
    expect(body.result.content[0]?.text).toBe("echo: ordering");

    // (b) Sinks were called — fire-and-forget does NOT mean "skip"
    expect(auditSink).toHaveBeenCalledOnce();
    expect(metricsSink.inc).toHaveBeenCalled();

    // (c) Audit event carries correct tool metadata
    expect(auditEvents[0]?.toolName).toBe("echo");
    expect(auditEvents[0]?.status).toBe("ok");

    // (d) Metrics emitted the standard tool_calls counter
    const toolCallsEntry = incCalls.find(([m]) => m === "tool_calls");
    expect(toolCallsEntry).toBeDefined();
    expect(toolCallsEntry?.[1]?.tool_name).toBe("echo");
  });

  it("slow sink (50 ms async) does NOT inflate tools/call response time", async () => {
    // Simulate a slow sink: each call returns a promise that resolves after 50 ms.
    // With the queueMicrotask fix, this delay must NOT appear in the handleRequest
    // wall-clock time because the sink is fired after the response is built.

    const SLOW_SINK_MS = 50;
    let sinkResolve: (() => void) | null = null;

    const slowMetricsSink: MetricsSink = {
      inc: vi.fn(() => {
        // Returns a promise that settles after SLOW_SINK_MS
        return new Promise<void>((resolve) => {
          sinkResolve = resolve;
          setTimeout(resolve, SLOW_SINK_MS);
        });
      }),
      observe: vi.fn(),
    };

    const user = makeUser("w11-slow-sink");
    const server = createServer(makeConfig({
      identity: makeIdentity(user),
      metricsSink: slowMetricsSink,
    }));

    const t0 = Date.now();
    const res = await server.handleRequest(
      makeRequest("tools/call", { name: "echo", arguments: { message: "slow-sink" } }),
      {},
    );
    const responseMs = Date.now() - t0;

    // The response must be received well before the sink's 50 ms delay.
    // We allow a generous 40 ms for the echo handler + kernel overhead
    // (this is a unit test running in-process, so it's fast).
    // The key assertion: responseMs must be << SLOW_SINK_MS.
    expect(res.status).toBe(200);
    expect(responseMs).toBeLessThan(SLOW_SINK_MS);

    // Let sinks resolve (flush timers)
    await new Promise<void>((r) => setTimeout(r, SLOW_SINK_MS + 10));

    // Sink was called (just after the response)
    expect(slowMetricsSink.inc).toHaveBeenCalled();

    // Response content is correct
    const body = await res.json() as { result: { content: Array<{ text: string }> } };
    expect(body.result.content[0]?.text).toBe("echo: slow-sink");
  });

  it("sink errors (sync throw) after response do not affect response status", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    const throwingAuditSink = vi.fn((_event: AuditEvent): void => {
      throw new Error("audit sink exploded");
    });

    const user = makeUser("w11-sink-throw");
    const server = createServer(makeConfig({
      identity: makeIdentity(user),
      auditSink: throwingAuditSink,
    }));

    const res = await server.handleRequest(
      makeRequest("tools/call", { name: "echo", arguments: { message: "sink-throw" } }),
      {},
    );

    // Response must be 200 regardless of sink throw
    expect(res.status).toBe(200);

    // Flush microtasks so the sink fires and its error is caught
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();

    // The error must have been caught and warned (not rethrown)
    const warnCalls = warn.mock.calls.map((c) => String(c[0]));
    const dropped = warnCalls.filter((msg) => msg.includes("auditSink threw"));
    expect(dropped.length).toBeGreaterThanOrEqual(1);

    warn.mockRestore();
  });

  it("sink async rejection after response is caught and warned", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    const rejectingMetricsSink: MetricsSink = {
      inc: vi.fn(() => Promise.reject(new Error("inc rejected"))),
      observe: vi.fn(() => Promise.reject(new Error("observe rejected"))),
    };

    const user = makeUser("w11-sink-reject");
    const server = createServer(makeConfig({
      identity: makeIdentity(user),
      metricsSink: rejectingMetricsSink,
    }));

    const res = await server.handleRequest(
      makeRequest("tools/call", { name: "echo", arguments: { message: "sink-reject" } }),
      {},
    );

    // Response must be 200 regardless of sink rejection
    expect(res.status).toBe(200);

    // Flush microtask + promise chain so allSettled + console.warn fire
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();

    // At least one rejection warning must have been logged
    const warnCalls = warn.mock.calls.map((c) => String(c[0]));
    const rejectionWarnings = warnCalls.filter((msg) =>
      msg.includes("metricsSink") || msg.includes("dropped"),
    );
    expect(rejectionWarnings.length).toBeGreaterThanOrEqual(1);

    warn.mockRestore();
  });
});
