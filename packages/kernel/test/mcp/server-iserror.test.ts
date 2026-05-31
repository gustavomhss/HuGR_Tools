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

  // Case 3: Handler returns hints → response includes hints under _meta.hints (F-MCP-03-A fix)
  // MCP spec defines result as {content, isError?, _meta?}. Top-level hints violate the spec.
  // The fix moves hints to _meta.hints (MCP-reserved pass-through namespace).
  it("tools/call returns hints under _meta.hints when handler provides them", async () => {
    const hintTool: ToolModule = {
      name: "hint_op",
      description: "Returns hints",
      schema: z.object({}),
      handler: async () => ({
        content: "done with hints",
        hints: ["Try increasing the limit", "Use a filter for better results"],
      }),
    };
    const server = createServer(makeConfig([hintTool]));

    const res = await server.handleRequest(makeRequest("hint_op"), {});
    expect(res.status).toBe(200);
    const body = await res.json() as { result: { isError: boolean; _meta: { hints: string[] }; content: Array<{ text: string }> } };
    expect(body.result.isError).toBe(false);
    // hints must be under _meta.hints (not top-level) per MCP spec
    expect(body.result._meta.hints).toEqual(["Try increasing the limit", "Use a filter for better results"]);
    expect("hints" in body.result).toBe(false); // must NOT appear at top level
  });

  // Case 4: Handler returns pagination → response includes pagination metadata
  it("tools/call returns pagination metadata when handler provides it", async () => {
    const pagedTool: ToolModule = {
      name: "paged_op",
      description: "Returns paginated results",
      schema: z.object({}),
      handler: async () => ({
        content: "page 1 results",
        pagination: {
          totalItems: 100,
          shownItems: 10,
          offset: 0,
          nextCursor: "cursor-abc",
          hasMore: true,
        },
      }),
    };
    const server = createServer(makeConfig([pagedTool]));

    const res = await server.handleRequest(makeRequest("paged_op"), {});
    expect(res.status).toBe(200);
    const body = await res.json() as {
      result: {
        isError: boolean;
        pagination: { totalItems: number; shownItems: number; nextCursor: string; hasMore: boolean };
        content: Array<{ text: string }>;
      };
    };
    expect(body.result.isError).toBe(false);
    expect(body.result.pagination.totalItems).toBe(100);
    expect(body.result.pagination.nextCursor).toBe("cursor-abc");
    expect(body.result.pagination.hasMore).toBe(true);
  });

  // Case 5: Handler returns empty hints array → _meta field omitted from response entirely
  it("tools/call omits _meta when hints is empty array", async () => {
    const noHintTool: ToolModule = {
      name: "nohint_op",
      description: "Returns empty hints",
      schema: z.object({}),
      handler: async () => ({ content: "done", hints: [] }),
    };
    const server = createServer(makeConfig([noHintTool]));

    const res = await server.handleRequest(makeRequest("nohint_op"), {});
    expect(res.status).toBe(200);
    const body = await res.json() as { result: Record<string, unknown> };
    expect(body.result.isError).toBe(false);
    expect("hints" in body.result).toBe(false); // must NOT appear at top level
    expect("_meta" in body.result).toBe(false); // must NOT include empty _meta: { hints: [] }
  });
});
