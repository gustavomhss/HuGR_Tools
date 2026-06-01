// pre-auth gate integration tests (through createServer).
// The gate runs BEFORE identity.authenticate, so a flood from one source is
// rejected before the auth cost is paid. Verified by asserting authenticate is
// NOT called once the gate trips.

import { describe, it, expect, vi } from "vitest";
import { z } from "zod";
import { createServer } from "../../src/mcp/server.js";
import type { ServerConfig } from "../../src/mcp/types.js";
import type { ToolModule } from "../../src/tool/types.js";
import type { IdentityProvider, User } from "../../src/ports/identity.js";

function makeUser(id = "u1"): User {
  return { id, plan: "pro", scopes: ["hugr:tools"] };
}

const echoTool: ToolModule = {
  name: "echo",
  description: "Echoes input",
  schema: z.object({ message: z.string() }),
  handler: async ({ message }) => ({ content: `echo: ${message}` }),
};

function makeCallRequest(ip?: string): Request {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (ip) headers["CF-Connecting-IP"] = ip;
  return new Request("https://mcp.example.com", {
    method: "POST",
    headers,
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name: "echo", arguments: { message: "x" } },
    }),
  });
}

function makeConfig(
  authenticate: IdentityProvider["authenticate"],
  overrides: Partial<ServerConfig<unknown>> = {},
): ServerConfig<unknown> {
  return {
    name: "test-server",
    version: "1.0.0",
    identity: { authenticate },
    tools: [echoTool],
    buildProvider: () => ({}),
    ...overrides,
  };
}

describe(" pre-auth gate", () => {
  it("is DISABLED by default — authenticate runs on every request", async () => {
    const authenticate = vi.fn().mockResolvedValue(makeUser());
    const server = createServer(makeConfig(authenticate));
    for (let i = 0; i < 5; i++) {
      await server.handleRequest(makeCallRequest("1.1.1.1"), {});
    }
    expect(authenticate).toHaveBeenCalledTimes(5);
  });

  it("trips per-source and rejects with 429 BEFORE authenticate is called", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const authenticate = vi.fn().mockResolvedValue(makeUser());
    const server = createServer(
      makeConfig(authenticate, { preAuthGate: { windowMs: 60_000, maxRequests: 2 } }),
    );

    // First 2 pass the gate (and reach authenticate).
    expect((await server.handleRequest(makeCallRequest("9.9.9.9"), {})).status).toBe(200);
    expect((await server.handleRequest(makeCallRequest("9.9.9.9"), {})).status).toBe(200);
    expect(authenticate).toHaveBeenCalledTimes(2);

    // 3rd is gated — 429, and authenticate must NOT be called again.
    const blocked = await server.handleRequest(makeCallRequest("9.9.9.9"), {});
    expect(blocked.status).toBe(429);
    expect(authenticate).toHaveBeenCalledTimes(2);

    const body = (await blocked.json()) as { error: { data: { error: string } } };
    expect(body.error.data.error).toBe("rate_limited");

    vi.useRealTimers();
  });

  it("buckets distinct sources independently", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const authenticate = vi.fn().mockResolvedValue(makeUser());
    const server = createServer(
      makeConfig(authenticate, { preAuthGate: { windowMs: 60_000, maxRequests: 1 } }),
    );

    expect((await server.handleRequest(makeCallRequest("1.1.1.1"), {})).status).toBe(200);
    // Same source again → gated.
    expect((await server.handleRequest(makeCallRequest("1.1.1.1"), {})).status).toBe(429);
    // Different source → fresh bucket, passes.
    expect((await server.handleRequest(makeCallRequest("2.2.2.2"), {})).status).toBe(200);

    vi.useRealTimers();
  });

  it("preAuthGate: true uses the default gate (300/60s)", async () => {
    const authenticate = vi.fn().mockResolvedValue(makeUser());
    const server = createServer(makeConfig(authenticate, { preAuthGate: true }));
    // Well under 300 — all pass.
    for (let i = 0; i < 10; i++) {
      expect((await server.handleRequest(makeCallRequest("3.3.3.3"), {})).status).toBe(200);
    }
  });
});
