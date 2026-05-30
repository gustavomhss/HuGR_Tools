// W14-SEC-FIX-2 — JSON-RPC envelope validation tests.
//
// Verifies:
//   1. jsonrpc != "2.0" → -32600 Invalid Request
//   2. missing jsonrpc field → -32600 Invalid Request
//   3. non-scalar id (object) → -32600 Invalid Request
//   4. string id > 256 chars → echoed back as 256-char prefix + "…"
//   5. valid request → still works (regression)

import { describe, it, expect, vi } from "vitest";
import { z } from "zod";
import { createServer } from "../../src/mcp/server.js";
import type { ServerConfig } from "../../src/mcp/types.js";
import type { ToolModule } from "../../src/tool/types.js";
import type { IdentityProvider, User } from "../../src/ports/identity.js";

// ── Helpers ──────────────────────────────────────────────────────────────────

function makeUser(): User {
  return { id: "u-envelope", plan: "pro", scopes: ["hugr:tools"] };
}

function makeIdentity(user: User = makeUser()): IdentityProvider {
  return { authenticate: vi.fn().mockResolvedValue(user) };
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

function makeRawRequest(body: unknown): Request {
  return new Request("https://mcp.example.com", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

// ── Tests ─────────────────────────────────────────────────────────────────────

describe("JSON-RPC envelope validation (FIX-2)", () => {
  it("accepts a valid jsonrpc 2.0 request", async () => {
    const server = createServer(makeConfig());
    const req = makeRawRequest({ jsonrpc: "2.0", id: 1, method: "tools/list" });
    const res = await server.handleRequest(req, {});
    expect(res.status).toBe(200);
    const json = (await res.json()) as Record<string, unknown>;
    expect(json["id"]).toBe(1);
    expect(json["error"]).toBeUndefined();
  });

  it("rejects jsonrpc: '1.0' with -32600 Invalid Request", async () => {
    const server = createServer(makeConfig());
    const req = makeRawRequest({ jsonrpc: "1.0", id: 1, method: "tools/list" });
    const res = await server.handleRequest(req, {});
    expect(res.status).toBe(400);
    const json = (await res.json()) as Record<string, unknown>;
    const error = json["error"] as Record<string, unknown>;
    expect(error["code"]).toBe(-32600);
    expect(json["id"]).toBeNull();
  });

  it("rejects missing jsonrpc field with -32600 Invalid Request", async () => {
    const server = createServer(makeConfig());
    const req = makeRawRequest({ id: 1, method: "tools/list" });
    const res = await server.handleRequest(req, {});
    expect(res.status).toBe(400);
    const json = (await res.json()) as Record<string, unknown>;
    const error = json["error"] as Record<string, unknown>;
    expect(error["code"]).toBe(-32600);
    expect(json["id"]).toBeNull();
  });

  it("rejects object id with -32600 Invalid Request", async () => {
    const server = createServer(makeConfig());
    const req = makeRawRequest({ jsonrpc: "2.0", id: { evil: "x" }, method: "tools/list" });
    const res = await server.handleRequest(req, {});
    expect(res.status).toBe(400);
    const json = (await res.json()) as Record<string, unknown>;
    const error = json["error"] as Record<string, unknown>;
    expect(error["code"]).toBe(-32600);
    expect(json["id"]).toBeNull();
  });

  it("truncates a 1000-char string id to 256 chars + '…'", async () => {
    const server = createServer(makeConfig());
    const longId = "x".repeat(1000);
    const req = makeRawRequest({ jsonrpc: "2.0", id: longId, method: "tools/list" });
    const res = await server.handleRequest(req, {});
    expect(res.status).toBe(200);
    const json = (await res.json()) as Record<string, unknown>;
    // The echoed id must be the truncated form, not the full 1000-char string
    const echoedId = json["id"] as string;
    expect(echoedId).toBe("x".repeat(256) + "…");
    expect(echoedId.length).toBe(257); // 256 chars + 1 ellipsis char
  });
});
