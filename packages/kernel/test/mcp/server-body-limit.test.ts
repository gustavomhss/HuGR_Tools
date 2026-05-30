// W13-SCHEMA-CAPS — Layer 1: kernel body-size limit tests.
//
// Ensures `createServer` rejects requests whose Content-Length exceeds
// `maxRequestBodyBytes` (default 1 MB) with HTTP 413 before any further
// processing (auth, JSON parse, schema validation).

import { describe, it, expect, vi } from "vitest";
import { z } from "zod";
import { createServer } from "../../src/mcp/server.js";
import type { ServerConfig } from "../../src/mcp/types.js";
import type { ToolModule } from "../../src/tool/types.js";
import type { IdentityProvider, User } from "../../src/ports/identity.js";

// ── Helpers ──────────────────────────────────────────────────────────────────

function makeUser(): User {
  return { id: "u-body-limit", plan: "pro", scopes: ["hugr:tools"] };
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

/** Build a minimal valid tools/call request with a spoofed Content-Length. */
function makeRequestWithContentLength(contentLengthBytes: number): Request {
  const body = JSON.stringify({
    jsonrpc: "2.0",
    id: 1,
    method: "tools/call",
    params: { name: "echo", arguments: { message: "hello" } },
  });
  return new Request("https://mcp.example.com", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      // Spoof the header — we're testing the header check, not the actual body read.
      "content-length": String(contentLengthBytes),
    },
    body,
  });
}

/** Build a normal tools/call request with no Content-Length header. */
function makeCallRequest(): Request {
  return new Request("https://mcp.example.com", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name: "echo", arguments: { message: "hello" } },
    }),
  });
}

// ── Tests ─────────────────────────────────────────────────────────────────────

describe("W13-SCHEMA-CAPS — Layer 1: kernel body size limit (default 1 MB)", () => {
  it("returns HTTP 413 when Content-Length exceeds 1 MB default", async () => {
    const server = createServer(makeConfig());
    const req = makeRequestWithContentLength(1_048_577); // 1 MB + 1 byte
    const res = await server.handleRequest(req, {});
    expect(res.status).toBe(413);
  });

  it("413 response is valid JSON-RPC 2.0 error with code -32000", async () => {
    const server = createServer(makeConfig());
    const req = makeRequestWithContentLength(2_000_000); // 2 MB
    const res = await server.handleRequest(req, {});
    expect(res.status).toBe(413);
    const body = await res.json() as {
      jsonrpc: string;
      id: null;
      error: { code: number; message: string; data: { error: string; hint: string } };
    };
    expect(body.jsonrpc).toBe("2.0");
    expect(body.id).toBeNull();
    expect(body.error.code).toBe(-32000);
    expect(body.error.data.error).toBe("payload_too_large");
    expect(typeof body.error.data.hint).toBe("string");
  });

  it("passes request of exactly 1 MB (Content-Length = 1_048_576)", async () => {
    const identity = makeIdentity();
    const server = createServer(makeConfig({ identity }));
    // Exactly at the limit — should NOT be rejected by the size guard.
    const req = makeRequestWithContentLength(1_048_576);
    // The body is actually tiny JSON; the guard only inspects the header.
    // After passing the size guard, authentication runs (returns user OK),
    // then JSON parse succeeds, schema validates, handler runs.
    const res = await server.handleRequest(req, {});
    // Status is 200 (tool called) or 400 (if body doesn't match header — acceptable).
    // Key assertion: NOT 413.
    expect(res.status).not.toBe(413);
  });

  it("passes request when Content-Length is absent (no header)", async () => {
    const server = createServer(makeConfig());
    const req = makeCallRequest(); // no explicit content-length
    const res = await server.handleRequest(req, {});
    expect(res.status).not.toBe(413);
    expect(res.status).toBe(200);
  });
});

describe("W13-SCHEMA-CAPS — Layer 1: custom maxRequestBodyBytes", () => {
  it("returns 413 when body exceeds custom limit (512 bytes)", async () => {
    const server = createServer(makeConfig({ maxRequestBodyBytes: 512 }));
    const req = makeRequestWithContentLength(513);
    const res = await server.handleRequest(req, {});
    expect(res.status).toBe(413);
  });

  it("passes request at exactly the custom limit (512 bytes)", async () => {
    const server = createServer(makeConfig({ maxRequestBodyBytes: 512 }));
    const req = makeRequestWithContentLength(512);
    const res = await server.handleRequest(req, {});
    expect(res.status).not.toBe(413);
  });

  it("auth is NOT called when body size check fails (early rejection)", async () => {
    const mockIdentity = makeIdentity();
    const server = createServer(makeConfig({ maxRequestBodyBytes: 100, identity: mockIdentity }));
    const req = makeRequestWithContentLength(1000);
    await server.handleRequest(req, {});
    expect(mockIdentity.authenticate).not.toHaveBeenCalled();
  });

  it("413 response body includes the byte limit in the message", async () => {
    const server = createServer(makeConfig({ maxRequestBodyBytes: 4096 }));
    const req = makeRequestWithContentLength(5000);
    const res = await server.handleRequest(req, {});
    const body = await res.json() as { error: { message: string } };
    expect(body.error.message).toContain("4096");
  });
});
