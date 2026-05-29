/**
 * Kernel isError flag tests — AUDIT-SEC §8.1.
 * Verifies that tools/call sets isError:false on success and isError:true
 * when the handler throws, so the bridge can distinguish the two cases.
 */
import { describe, it, expect } from "vitest";
import { z } from "zod";
import { createServer } from "../../src/mcp/server.js";
import type { ServerConfig } from "../../src/mcp/types.js";
import type { ToolModule } from "../../src/tool/types.js";
import type { IdentityProvider, User } from "../../src/ports/identity.js";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeUser(): User {
  return { id: "u-iserror", plan: "pro", scopes: ["hugr:tools"] };
}

function makeIdentity(user: User = makeUser()): IdentityProvider {
  return { authenticate: async () => user };
}

function makeRequest(toolName: string, args: Record<string, unknown> = {}): Request {
  return new Request("https://mcp.example.com", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: toolName, arguments: args } }),
  });
}

function makeConfig(tools: ToolModule[]): ServerConfig<unknown> {
  return {
    name: "iserror-test-server",
    version: "1.0.0",
    identity: makeIdentity(),
    tools,
    buildProvider: () => ({}),
  };
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("kernel isError flag", () => {
  // Case 1: Handler returns ToolResult normally → response isError:false
  it("sets isError:false when handler returns successfully", async () => {
    const successTool: ToolModule = {
      name: "success_op",
      description: "Returns normally",
      schema: z.object({}),
      handler: async () => ({ content: "all good" }),
    };
    const server = createServer(makeConfig([successTool]));

    const res = await server.handleRequest(makeRequest("success_op"), {});
    expect(res.status).toBe(200);
    const body = await res.json() as { result: { isError: boolean; content: Array<{ text: string }> } };
    expect(body.result.isError).toBe(false);
    expect(body.result.content[0]?.text).toBe("all good");
  });

  // Case 2: Handler throws → response isError:true AND result.content contains error
  it("sets isError:true and includes error text in content when handler throws", async () => {
    const failingTool: ToolModule = {
      name: "failing_op",
      description: "Always throws",
      schema: z.object({}),
      handler: async () => { throw new Error("provider unavailable"); },
    };
    const server = createServer(makeConfig([failingTool]));

    const res = await server.handleRequest(makeRequest("failing_op"), {});
    expect(res.status).toBe(200); // graceful degradation — still 200
    const body = await res.json() as { result: { isError: boolean; content: Array<{ text: string }> } };
    expect(body.result.isError).toBe(true);
    expect(body.result.content[0]?.text).toContain("Error");
  });
});
