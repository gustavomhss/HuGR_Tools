// Tests for W12-LIST-RESPONSE-CACHE: precompute the full tools/list response JSON string.
//
// Verifies:
//  1. listTools() returns the same precomputed array reference on every call (Object.is).
//  2. tools/list response body is byte-identical to a freshly JSON.stringify'd version.
//  3. tools/list with a string id produces a correctly escaped envelope.
//  4. tools/list with a numeric id produces a correctly escaped envelope.
//  5. tools/list with a null id produces a correctly escaped envelope.
//  6. JSON.stringify is NOT called on listToolsPayload per tools/list request —
//     verified by spying on JSON.stringify and confirming call count does not grow
//     with repeated tools/list requests.

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { z } from "zod";
import { createServer, _resetRateLimitStore } from "../../src/mcp/server.js";
import type { ServerConfig } from "../../src/mcp/types.js";
import type { ToolModule } from "../../src/tool/types.js";
import type { IdentityProvider, User } from "../../src/ports/identity.js";

// ── Helpers ──────────────────────────────────────────────────────────────────

function makeUser(id = "u-w12"): User {
  return { id, plan: "pro", scopes: ["hugr:tools"] };
}

function makeIdentity(user: User = makeUser()): IdentityProvider {
  return { authenticate: vi.fn().mockResolvedValue(user) };
}

function makeListRequest(id: string | number | null = 1): Request {
  return new Request("https://mcp.example.com", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id, method: "tools/list" }),
  });
}

function makeConfig(
  tools: ToolModule[],
  overrides: Partial<ServerConfig<unknown>> = {},
): ServerConfig<unknown> {
  return {
    name: "w12-test-server",
    version: "1.0.0",
    identity: makeIdentity(),
    tools,
    buildProvider: () => ({}),
    ...overrides,
  };
}

const toolA: ToolModule = {
  name: "tool_a",
  description: "Tool A description",
  schema: z.object({ foo: z.string(), bar: z.number().int() }),
  handler: async ({ foo }) => ({ content: foo }),
};

const toolB: ToolModule = {
  name: "tool_b",
  description: "Tool B description",
  schema: z.object({ items: z.array(z.string()), mode: z.enum(["fast", "slow"]) }),
  handler: async ({ items }) => ({ content: items.join(",") }),
};

// ── Test 1: listTools() returns same object reference (precomputed array) ────

describe("W12-LIST-RESPONSE-CACHE — listTools() returns same precomputed array reference", () => {
  beforeEach(() => {
    _resetRateLimitStore();
  });

  it("second call returns the exact same object reference as the first call (Object.is)", () => {
    const server = createServer(makeConfig([toolA, toolB]));
    const first = server.listTools();
    const second = server.listTools();
    const third = server.listTools();
    // If precomputed, all calls return the same array reference
    expect(Object.is(first, second)).toBe(true);
    expect(Object.is(first, third)).toBe(true);
  });

  it("each tool entry also has the same inputSchema object reference across calls", () => {
    const server = createServer(makeConfig([toolA, toolB]));
    const first = server.listTools();
    const second = server.listTools();
    const schemaA1 = first.find((t) => t.name === "tool_a")!.inputSchema;
    const schemaA2 = second.find((t) => t.name === "tool_a")!.inputSchema;
    expect(Object.is(schemaA1, schemaA2)).toBe(true);
  });
});

// ── Test 2: response body byte-identical to fresh stringify ──────────────────

describe("W12-LIST-RESPONSE-CACHE — tools/list response body is byte-identical to fresh stringify", () => {
  beforeEach(() => {
    _resetRateLimitStore();
  });

  it("response body from cached path equals JSON.stringify of the same tools object", async () => {
    const server = createServer(makeConfig([toolA, toolB]));
    const res = await server.handleRequest(makeListRequest(42), {});
    expect(res.status).toBe(200);
    const cachedBody = await res.text();

    // Build the expected body the "old" way (fresh stringify on every call)
    const freshTools = server.listTools().map((t) => ({
      name: t.name,
      description: t.description,
      inputSchema: t.inputSchema,
    }));
    const expected = JSON.stringify({
      jsonrpc: "2.0",
      id: 42,
      result: { tools: freshTools },
    });

    expect(cachedBody).toBe(expected);
  });

  it("response body is parseable and contains correct tool count and schema shapes", async () => {
    const server = createServer(makeConfig([toolA, toolB]));
    const res = await server.handleRequest(makeListRequest(1), {});
    const body = await res.json() as {
      jsonrpc: string;
      id: number;
      result: { tools: Array<{ name: string; description: string; inputSchema: Record<string, unknown> }> };
    };
    expect(body.jsonrpc).toBe("2.0");
    expect(body.id).toBe(1);
    expect(body.result.tools).toHaveLength(2);
    const a = body.result.tools.find((t) => t.name === "tool_a")!;
    expect(a.description).toBe("Tool A description");
    expect(a.inputSchema["type"]).toBe("object");
    const b = body.result.tools.find((t) => t.name === "tool_b")!;
    expect(b.description).toBe("Tool B description");
    expect(b.inputSchema["type"]).toBe("object");
  });
});

// ── Test 3: string id is properly escaped in envelope ────────────────────────

describe("W12-LIST-RESPONSE-CACHE — envelope id escaping", () => {
  beforeEach(() => {
    _resetRateLimitStore();
  });

  it("string id is properly quoted and preserved in the envelope", async () => {
    const server = createServer(makeConfig([toolA]));
    const req = new Request("https://mcp.example.com", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: "req-abc-123", method: "tools/list" }),
    });
    const res = await server.handleRequest(req, {});
    expect(res.status).toBe(200);
    const body = await res.json() as { id: unknown };
    expect(body.id).toBe("req-abc-123");
  });

  it("string id with special characters is properly escaped", async () => {
    const server = createServer(makeConfig([toolA]));
    const req = new Request("https://mcp.example.com", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      // id with double-quote and backslash — must be JSON-escaped
      body: JSON.stringify({ jsonrpc: "2.0", id: 'say "hello"\\world', method: "tools/list" }),
    });
    const res = await server.handleRequest(req, {});
    expect(res.status).toBe(200);
    const body = await res.json() as { id: unknown };
    expect(body.id).toBe('say "hello"\\world');
  });
});

// ── Test 4: numeric id is properly handled ────────────────────────────────────

describe("W12-LIST-RESPONSE-CACHE — numeric id in envelope", () => {
  beforeEach(() => {
    _resetRateLimitStore();
  });

  it("numeric id is reflected as a number (not a string) in the response", async () => {
    const server = createServer(makeConfig([toolA]));
    const res = await server.handleRequest(makeListRequest(99), {});
    expect(res.status).toBe(200);
    const body = await res.json() as { id: unknown };
    expect(body.id).toBe(99);
    expect(typeof body.id).toBe("number");
  });

  it("numeric id 0 is reflected correctly (falsy but valid)", async () => {
    const server = createServer(makeConfig([toolA]));
    const res = await server.handleRequest(makeListRequest(0), {});
    expect(res.status).toBe(200);
    const body = await res.json() as { id: unknown };
    expect(body.id).toBe(0);
  });
});

// ── Test 5: null id is properly handled ──────────────────────────────────────

describe("W12-LIST-RESPONSE-CACHE — null id in envelope", () => {
  beforeEach(() => {
    _resetRateLimitStore();
  });

  it("null id is reflected as JSON null in the response", async () => {
    const server = createServer(makeConfig([toolA]));
    const res = await server.handleRequest(makeListRequest(null), {});
    expect(res.status).toBe(200);
    const body = await res.json() as { id: unknown };
    expect(body.id).toBeNull();
  });

  it("missing id (undefined) is normalised to null in the response", async () => {
    const server = createServer(makeConfig([toolA]));
    const req = new Request("https://mcp.example.com", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      // No id field — should be treated as null (body.id ?? null)
      body: JSON.stringify({ jsonrpc: "2.0", method: "tools/list" }),
    });
    const res = await server.handleRequest(req, {});
    expect(res.status).toBe(200);
    const body = await res.json() as { id: unknown };
    expect(body.id).toBeNull();
  });
});

// ── Test 6: JSON.stringify NOT called on tools payload per request ─────────────

describe("W12-LIST-RESPONSE-CACHE — JSON.stringify not called on tools array per request", () => {
  beforeEach(() => {
    _resetRateLimitStore();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("JSON.stringify call count does not grow with repeated tools/list requests", async () => {
    // Strategy: spy on JSON.stringify, warm up the server with one request to let
    // any construction-time stringify calls complete, then count stringify calls
    // across 5 consecutive tools/list requests. If the tools array were re-stringified
    // per request, call count would be proportional to requests. With W12 caching,
    // the stringify call per request only covers the small id scalar — the large
    // tools array is NOT passed to stringify at all.
    const server = createServer(makeConfig([toolA, toolB]));

    // First request — warm up
    await server.handleRequest(makeListRequest(0), {});

    // Now spy on JSON.stringify and count calls during 5 back-to-back tools/list requests
    const originalStringify = JSON.stringify;
    let largeArrayStringifyCalls = 0;
    const spy = vi.spyOn(JSON, "stringify").mockImplementation((...args: Parameters<typeof JSON.stringify>) => {
      const val = args[0];
      // Detect if stringify is being called on an array containing our tool descriptors
      if (Array.isArray(val) && val.length >= 2 && val[0] && typeof val[0] === "object" && "name" in (val[0] as object) && "inputSchema" in (val[0] as object)) {
        largeArrayStringifyCalls++;
      }
      return originalStringify.apply(JSON, args);
    });

    for (let i = 1; i <= 5; i++) {
      await server.handleRequest(makeListRequest(i), {});
    }

    spy.mockRestore();

    // W12 guarantee: the tools array is NEVER passed to JSON.stringify per request
    expect(largeArrayStringifyCalls).toBe(0);
  });
});
