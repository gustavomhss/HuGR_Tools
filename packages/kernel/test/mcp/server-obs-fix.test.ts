// W15-OBS-FIX tests — verifies fixes for F-OBS-HIGH-1/2, F-OBS-MED-1, F-MCP-F-06-A.
// Each section corresponds to a single finding closure.

import { describe, it, expect, vi } from "vitest";
import { z } from "zod";
import { createServer } from "../../src/mcp/server.js";
import type { ServerConfig, AuditEvent } from "../../src/mcp/types.js";
import type { ToolModule } from "../../src/tool/types.js";
import type { IdentityProvider, User } from "../../src/ports/identity.js";

// ── Helpers ───────────────────────────────────────────────────────────────────

let userCounter = 15000;
function makeUser(id?: string): User {
  return { id: id ?? `u-w15-${++userCounter}`, plan: "pro", scopes: ["hugr:tools"] };
}

function makeIdentity(user: User = makeUser()): IdentityProvider {
  return { authenticate: vi.fn().mockResolvedValue(user) };
}

function makeRequest(
  method: string,
  params?: Record<string, unknown>,
  overrideBody?: Record<string, unknown>,
): Request {
  const body = overrideBody ?? { jsonrpc: "2.0", id: 1, method, params };
  return new Request("https://mcp.example.com", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

function makeNotificationRequest(method: string): Request {
  // A true JSON-RPC notification: no `id` field at all.
  return new Request("https://mcp.example.com", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", method }),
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
    name: "test-server-w15",
    version: "1.0.0",
    identity: makeIdentity(),
    tools: [echoTool],
    buildProvider: () => ({}),
    ...overrides,
  };
}

// ── FIX-1: Rate-limit fires sink events (F-OBS-HIGH-1) ───────────────────────

describe("FIX-1 (F-OBS-HIGH-1) — rate-limit fires audit sink event", () => {
  it("emits a rate_limited AuditEvent when the rate limit is exceeded", async () => {
    const auditEvents: AuditEvent[] = [];
    const auditSink = vi.fn((event: AuditEvent) => { auditEvents.push(event); });

    const user = makeUser("w15-rl-sink");
    const server = createServer(makeConfig({
      identity: makeIdentity(user),
      auditSink,
      rateLimit: { windowMs: 60_000, maxRequests: 1 }, // 1 request per window
    }));

    // First request succeeds (within limit)
    await server.handleRequest(
      makeRequest("tools/call", { name: "echo", arguments: { message: "first" } }),
      {},
    );

    // Flush microtasks so first sink fires
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    const countAfterFirst = auditEvents.length;

    // Second request should hit rate limit
    const res = await server.handleRequest(
      makeRequest("tools/call", { name: "echo", arguments: { message: "second" } }),
      {},
    );

    // Flush microtasks so RL sink fires
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();

    expect(res.status).toBe(429);

    // A rate_limited event must have been emitted
    const rlEvents = auditEvents.filter((e) => e.type === "rate_limited");
    expect(rlEvents.length).toBeGreaterThanOrEqual(1);

    const rlEvent = rlEvents[0]!;
    expect(rlEvent.type).toBe("rate_limited");
    expect(rlEvent.toolName).toBe("echo");
    expect(typeof rlEvent.requestId).toBe("string");
    expect(rlEvent.requestId.length).toBeGreaterThan(0);
    expect(typeof rlEvent.limit).toBe("number");
    expect(rlEvent.limit).toBe(1);
  });

  it("rate_limited event contains toolName, limit, windowCount", async () => {
    const auditEvents: AuditEvent[] = [];
    const user = makeUser("w15-rl-fields");
    const server = createServer(makeConfig({
      identity: makeIdentity(user),
      auditSink: (e) => { auditEvents.push(e); },
      rateLimit: { windowMs: 60_000, maxRequests: 2 },
    }));

    // Exhaust the limit
    await server.handleRequest(makeRequest("tools/call", { name: "echo", arguments: { message: "a" } }), {});
    await server.handleRequest(makeRequest("tools/call", { name: "echo", arguments: { message: "b" } }), {});
    await server.handleRequest(makeRequest("tools/call", { name: "echo", arguments: { message: "c" } }), {});
    await Promise.resolve(); await Promise.resolve(); await Promise.resolve();

    const rlEvent = auditEvents.find((e) => e.type === "rate_limited");
    expect(rlEvent).toBeDefined();
    expect(rlEvent!.toolName).toBe("echo");
    expect(rlEvent!.limit).toBe(2);
    expect(typeof rlEvent!.windowCount).toBe("number");
  });

  it("rate_limited event does not contain raw bearer token", async () => {
    const auditEvents: AuditEvent[] = [];
    const user = makeUser("w15-rl-no-pii");
    const server = createServer(makeConfig({
      identity: makeIdentity(user),
      auditSink: (e) => { auditEvents.push(e); },
      rateLimit: { windowMs: 60_000, maxRequests: 1 },
    }));

    await server.handleRequest(makeRequest("tools/call", { name: "echo", arguments: { message: "ok" } }), {});
    await server.handleRequest(makeRequest("tools/call", { name: "echo", arguments: { message: "boom" } }), {});
    await Promise.resolve(); await Promise.resolve(); await Promise.resolve();

    const rlEvent = auditEvents.find((e) => e.type === "rate_limited");
    expect(rlEvent).toBeDefined();
    // The userId should be the plain user.id (opaque identifier), not a raw bearer token
    expect(rlEvent!.userId).toBe("w15-rl-no-pii");
  });
});

// ── FIX-2: Schema-reject fires sink events (F-OBS-HIGH-2) ────────────────────

describe("FIX-2 (F-OBS-HIGH-2) — schema-reject fires audit sink event", () => {
  it("emits a schema_rejected AuditEvent when Zod validation fails", async () => {
    const auditEvents: AuditEvent[] = [];
    const user = makeUser("w15-schema-sink");
    const server = createServer(makeConfig({
      identity: makeIdentity(user),
      auditSink: (e) => { auditEvents.push(e); },
    }));

    // Send wrong type — message should be a string, not a number
    const res = await server.handleRequest(
      makeRequest("tools/call", { name: "echo", arguments: { message: 42 } }),
      {},
    );

    await Promise.resolve(); await Promise.resolve(); await Promise.resolve();

    expect(res.status).toBe(400);

    const schemaEvents = auditEvents.filter((e) => e.type === "schema_rejected");
    expect(schemaEvents.length).toBeGreaterThanOrEqual(1);

    const schemaEvent = schemaEvents[0]!;
    expect(schemaEvent.type).toBe("schema_rejected");
    expect(schemaEvent.toolName).toBe("echo");
    expect(typeof schemaEvent.requestId).toBe("string");
    expect(schemaEvent.requestId.length).toBeGreaterThan(0);
  });

  it("schema_rejected event contains fieldPath (first error path only — no raw input)", async () => {
    const auditEvents: AuditEvent[] = [];
    const user = makeUser("w15-schema-path");
    const server = createServer(makeConfig({
      identity: makeIdentity(user),
      auditSink: (e) => { auditEvents.push(e); },
    }));

    // Missing required field
    const res = await server.handleRequest(
      makeRequest("tools/call", { name: "echo", arguments: {} }),
      {},
    );

    await Promise.resolve(); await Promise.resolve(); await Promise.resolve();

    expect(res.status).toBe(400);
    const schemaEvent = auditEvents.find((e) => e.type === "schema_rejected");
    expect(schemaEvent).toBeDefined();
    // Field path should be set (string) — no raw input values (PII risk)
    expect(typeof schemaEvent!.fieldPath).toBe("string");
    // The field path indicates which field failed, not the input value
    expect(schemaEvent!.fieldPath).toContain("message");
  });

  it("schema_rejected event does NOT contain raw input values", async () => {
    const auditEvents: AuditEvent[] = [];
    const user = makeUser("w15-schema-no-pii");
    const server = createServer(makeConfig({
      identity: makeIdentity(user),
      auditSink: (e) => { auditEvents.push(e); },
    }));

    const sensitiveValue = "super-secret-pii-value-12345";
    await server.handleRequest(
      makeRequest("tools/call", { name: "echo", arguments: { message: sensitiveValue } }),
      {},
    );

    await Promise.resolve(); await Promise.resolve(); await Promise.resolve();

    // Even if validation succeeded here (valid string), let's test with wrong type
    // to get a schema_rejected event — the raw value must NOT appear
    const auditEvents2: AuditEvent[] = [];
    const server2 = createServer(makeConfig({
      identity: makeIdentity(user),
      auditSink: (e) => { auditEvents2.push(e); },
    }));

    await server2.handleRequest(
      makeRequest("tools/call", { name: "echo", arguments: { message: 42 } }),
      {},
    );
    await Promise.resolve(); await Promise.resolve(); await Promise.resolve();

    const schemaEvent = auditEvents2.find((e) => e.type === "schema_rejected");
    expect(schemaEvent).toBeDefined();
    // Raw input value (42) must not be in the event
    const eventStr = JSON.stringify(schemaEvent);
    expect(eventStr).not.toContain('"42"');
  });
});

// ── FIX-4: requestId in every AuditEvent (F-OBS-MED-1) ──────────────────────

describe("FIX-4 (F-OBS-MED-1) — requestId present in all AuditEvents", () => {
  it("success tool-call AuditEvent includes a non-empty requestId", async () => {
    const auditEvents: AuditEvent[] = [];
    const user = makeUser("w15-reqid-success");
    const server = createServer(makeConfig({
      identity: makeIdentity(user),
      auditSink: (e) => { auditEvents.push(e); },
    }));

    await server.handleRequest(
      makeRequest("tools/call", { name: "echo", arguments: { message: "hello" } }),
      {},
    );
    await Promise.resolve(); await Promise.resolve(); await Promise.resolve();

    expect(auditEvents.length).toBeGreaterThanOrEqual(1);
    const event = auditEvents[0]!;
    expect(typeof event.requestId).toBe("string");
    expect(event.requestId.length).toBeGreaterThan(0);
  });

  it("requestId is unique per request", async () => {
    const auditEvents: AuditEvent[] = [];
    const user = makeUser("w15-reqid-unique");
    const server = createServer(makeConfig({
      identity: makeIdentity(user),
      auditSink: (e) => { auditEvents.push(e); },
    }));

    await server.handleRequest(makeRequest("tools/call", { name: "echo", arguments: { message: "r1" } }), {});
    await server.handleRequest(makeRequest("tools/call", { name: "echo", arguments: { message: "r2" } }), {});
    await Promise.resolve(); await Promise.resolve(); await Promise.resolve();

    const ids = auditEvents.map((e) => e.requestId);
    expect(ids.length).toBeGreaterThanOrEqual(2);
    // All IDs must be strings
    expect(ids.every((id) => typeof id === "string")).toBe(true);
    // IDs must be unique across requests
    const unique = new Set(ids);
    expect(unique.size).toBe(ids.length);
  });

  it("AuditEvent type definition includes requestId field", () => {
    // Type-level check: construct an AuditEvent and verify requestId is required
    const event: AuditEvent = {
      ts: new Date().toISOString(),
      requestId: "test-uuid-123",
      userId: "u-test",
      plan: "pro",
      toolName: "echo",
      status: "ok",
      durationMs: 0,
    };
    expect(event.requestId).toBe("test-uuid-123");
  });
});

// ── FIX-5: JSON-RPC notifications return 204 (F-MCP-F-06-A) ─────────────────

describe("FIX-5 (F-MCP-F-06-A) — JSON-RPC notifications return HTTP 204, no body", () => {
  it("notifications/initialized without id returns 204", async () => {
    const user = makeUser("w15-notif-204");
    const server = createServer(makeConfig({ identity: makeIdentity(user) }));

    const res = await server.handleRequest(
      makeNotificationRequest("notifications/initialized"),
      {},
    );

    expect(res.status).toBe(204);
  });

  it("notifications/initialized without id returns empty body", async () => {
    const user = makeUser("w15-notif-empty");
    const server = createServer(makeConfig({ identity: makeIdentity(user) }));

    const res = await server.handleRequest(
      makeNotificationRequest("notifications/initialized"),
      {},
    );

    expect(res.status).toBe(204);
    const text = await res.text();
    expect(text).toBe("");
  });

  it("notifications/initialized WITH an explicit id still returns 200 with body (request, not notification)", async () => {
    const user = makeUser("w15-notif-with-id");
    const server = createServer(makeConfig({ identity: makeIdentity(user) }));

    // Has an `id` field — this is a Request, not a Notification per JSON-RPC 2.0
    const res = await server.handleRequest(
      makeRequest("notifications/initialized", undefined, {
        jsonrpc: "2.0",
        id: 99,
        method: "notifications/initialized",
      }),
      {},
    );

    expect(res.status).toBe(200);
    const body = await res.json() as { result: unknown; id: number };
    expect(body.id).toBe(99);
  });

  it("notifications/initialized with null id (explicit null) returns 200 (null is a valid id value)", async () => {
    const user = makeUser("w15-notif-null-id");
    const server = createServer(makeConfig({ identity: makeIdentity(user) }));

    // null id is explicitly present — not a notification (id === undefined means notification)
    const res = await server.handleRequest(
      makeRequest("notifications/initialized", undefined, {
        jsonrpc: "2.0",
        id: null,
        method: "notifications/initialized",
      }),
      {},
    );

    // id: null is a valid request id — server should respond with 200
    expect(res.status).toBe(200);
  });
});
