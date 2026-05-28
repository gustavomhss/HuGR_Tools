import { describe, it, expect, vi } from "vitest";
import { z } from "zod";
import { createServer } from "../../src/mcp/server.js";
import type { ServerConfig } from "../../src/mcp/types.js";
import type { ToolModule } from "../../src/tool/types.js";
import type { IdentityProvider, User } from "../../src/ports/identity.js";
import { ToolExecutionError } from "../../src/formatter/errors.js";

// ── Helpers ──────────────────────────────────────────────────────────────────

function makeUser(plan: User["plan"] = "pro"): User {
  return { id: "u1", plan, scopes: ["hugr:tools"] };
}

function makeIdentity(user: User = makeUser()): IdentityProvider {
  return { authenticate: vi.fn().mockResolvedValue(user) };
}

function makeRequest(method: string, params?: Record<string, unknown>): Request {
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

  it("returns -32601 for unknown tool", async () => {
    const server = createServer(makeConfig());
    const req = makeRequest("tools/call", { name: "no_such_tool", arguments: {} });
    const res = await server.handleRequest(req, {});
    const body = await res.json() as { error: { code: number } };
    expect(body.error.code).toBe(-32601);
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
