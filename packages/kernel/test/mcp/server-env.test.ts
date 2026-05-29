// Tests for W5-CORE: ToolContext.env propagation
// W5 SaaS HIGH: env passed to handleRequest must reach handler via ctx.env

import { describe, it, expect, vi } from "vitest";
import { z } from "zod";
import { createServer } from "../../src/mcp/server.js";
import type { ServerConfig } from "../../src/mcp/types.js";
import type { ToolModule, ToolContext } from "../../src/tool/types.js";
import type { IdentityProvider, User } from "../../src/ports/identity.js";

// ── Helpers ───────────────────────────────────────────────────────────────────

function makeUser(id = "u-w5"): User {
  return { id, plan: "pro", scopes: ["hugr:tools"] };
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

function makeConfig(
  tool: ToolModule,
  overrides: Partial<ServerConfig<unknown>> = {},
): ServerConfig<unknown> {
  return {
    name: "test-server",
    version: "1.0.0",
    identity: makeIdentity(),
    tools: [tool],
    buildProvider: () => ({}),
    ...overrides,
  };
}

// ── ctx.env propagation tests ─────────────────────────────────────────────────

describe("W5 — ToolContext.env propagation via handleRequest", () => {
  it("ctx.env is the env object passed to handleRequest", async () => {
    let capturedCtx: ToolContext | undefined;

    const envCaptureTool: ToolModule = {
      name: "env_capture",
      description: "Captures the ctx.env for inspection",
      schema: z.object({}),
      handler: async (_input, ctx) => {
        capturedCtx = ctx as ToolContext;
        return { content: "ok" };
      },
    };

    const uniqueEnv = { HUGR_TOKEN_BUDGET: "500", _marker: "w5-test-unique" };
    const server = createServer(makeConfig(envCaptureTool));

    const res = await server.handleRequest(
      makeRequest("tools/call", { name: "env_capture", arguments: {} }),
      uniqueEnv,
    );

    expect(res.status).toBe(200);
    expect(capturedCtx).toBeDefined();
    expect(capturedCtx!.env).toBe(uniqueEnv);
    expect(capturedCtx!.env!["HUGR_TOKEN_BUDGET"]).toBe("500");
    expect(capturedCtx!.env!["_marker"]).toBe("w5-test-unique");
  });

  it("ctx.env matches the exact env reference provided to handleRequest", async () => {
    let receivedEnv: Record<string, unknown> | undefined;

    const envRefTool: ToolModule = {
      name: "env_ref",
      description: "Checks env object identity",
      schema: z.object({}),
      handler: async (_input, ctx) => {
        receivedEnv = (ctx as ToolContext).env;
        return { content: "ok" };
      },
    };

    const hostEnv = { SOME_VAR: "some_value" };
    const server = createServer(makeConfig(envRefTool));

    const res = await server.handleRequest(
      makeRequest("tools/call", { name: "env_ref", arguments: {} }),
      hostEnv,
    );

    expect(res.status).toBe(200);
    // Strict reference equality — same object, not a copy
    expect(receivedEnv).toBe(hostEnv);
  });
});
