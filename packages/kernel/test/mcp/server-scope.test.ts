/**
 * Kernel scope enforcement tests — AUDIT-SEC §2.1.
 * Verifies that tools/call checks tool.required_scope against user.scopes
 * and returns 403 forbidden when required scopes are missing.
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

function makeUser(scopes: string[], plan: User["plan"] = "pro", id = "u-scope"): User {
  return { id, plan, scopes };
}

function makeIdentity(user: User): IdentityProvider {
  return { authenticate: async () => user };
}

function makeRequest(toolName: string, args: Record<string, unknown> = {}): Request {
  return new Request("https://mcp.example.com", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: toolName, arguments: args } }),
  });
}

function makeScopedTool(requiredScope: string[] | undefined): ToolModule {
  const tool: ToolModule = {
    name: "scoped_op",
    description: "Requires specific scopes",
    schema: z.object({}),
    handler: async () => ({ content: "scoped result" }),
  };
  if (requiredScope !== undefined) {
    tool.required_scope = requiredScope;
  }
  return tool;
}

function makeConfig(tool: ToolModule, user: User): ServerConfig<unknown> {
  return {
    name: "scope-test-server",
    version: "1.0.0",
    identity: makeIdentity(user),
    tools: [tool],
    buildProvider: () => ({}),
  };
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("kernel scope enforcement", () => {
  // Case 1: Tool with required_scope, user has it → 200 ok
  it("allows call when user has the required scope", async () => {
    const scope = "hugr:toolkits:provider:cloudflare";
    const tool = makeScopedTool([scope]);
    const user = makeUser([scope]);
    const server = createServer(makeConfig(tool, user));

    const res = await server.handleRequest(makeRequest("scoped_op"), {});
    expect(res.status).toBe(200);
    const body = await res.json() as { result: { content: Array<{ text: string }> } };
    expect(body.result.content[0]?.text).toBe("scoped result");
  });

  // Case 2: Same tool, user missing the scope → 403 + forbidden error code
  it("returns 403 forbidden when user is missing the required scope", async () => {
    const scope = "hugr:toolkits:provider:cloudflare";
    const tool = makeScopedTool([scope]);
    const user = makeUser(["hugr:toolkits:read"]); // missing cloudflare scope
    const server = createServer(makeConfig(tool, user));

    const res = await server.handleRequest(makeRequest("scoped_op"), {});
    expect(res.status).toBe(403);
    const body = await res.json() as { error: { data: { error: string } } };
    expect(body.error.data.error).toBe("forbidden");
  });

  // Case 3: Tool with required_scope: [] → no enforcement
  it("allows call when required_scope is an empty array", async () => {
    const tool = makeScopedTool([]);
    const user = makeUser([]); // no scopes at all
    const server = createServer(makeConfig(tool, user));

    const res = await server.handleRequest(makeRequest("scoped_op"), {});
    expect(res.status).toBe(200);
  });

  // Case 4: Tool without required_scope (undefined) → no enforcement
  it("allows call when required_scope is not defined on tool", async () => {
    const tool = makeScopedTool(undefined);
    const user = makeUser([]); // no scopes
    const server = createServer(makeConfig(tool, user));

    const res = await server.handleRequest(makeRequest("scoped_op"), {});
    expect(res.status).toBe(200);
  });

  // Case 5: Multiple required scopes; user has 1 of 2 → 403, message lists missing
  it("returns 403 and lists the missing scope when user has only partial scopes", async () => {
    const tool = makeScopedTool(["hugr:toolkits:read", "hugr:toolkits:provider:cloudflare"]);
    const user = makeUser(["hugr:toolkits:read"]); // missing cloudflare scope
    const server = createServer(makeConfig(tool, user));

    const res = await server.handleRequest(makeRequest("scoped_op"), {});
    expect(res.status).toBe(403);
    const body = await res.json() as { error: { message: string; data: { error: string; hint: string } } };
    expect(body.error.data.error).toBe("forbidden");
    expect(body.error.data.hint).toContain("hugr:toolkits:provider:cloudflare");
  });

  // Case 6: Tool with required_scope, user has empty scopes array → 403
  it("returns 403 when user has no scopes at all", async () => {
    const tool = makeScopedTool(["hugr:toolkits:provider:cloudflare"]);
    const user = makeUser([]); // empty scopes
    const server = createServer(makeConfig(tool, user));

    const res = await server.handleRequest(makeRequest("scoped_op"), {});
    expect(res.status).toBe(403);
    const body = await res.json() as { error: { data: { error: string } } };
    expect(body.error.data.error).toBe("forbidden");
  });

  // Case 7: user.scopes === undefined → fail-closed, must return 403 not 500
  it("user.scopes === undefined returns 403, not 500", async () => {
    const tool = makeScopedTool(["hugr:toolkits:read"]);
    // Coerce undefined into the User shape to simulate a misbehaving IdentityProvider
    const user = { id: "u-undef", plan: "pro" as const, scopes: undefined as unknown as string[] };
    const server = createServer(makeConfig(tool, user));

    const res = await server.handleRequest(makeRequest("scoped_op"), {});
    expect(res.status).toBe(403);
    const body = await res.json() as { error: { data: { error: string } } };
    expect(body.error.data.error).toBe("forbidden");
  });

  // Case 8: user.scopes === null → fail-closed, must return 403 not 500
  it("user.scopes is null returns 403, not 500", async () => {
    const tool = makeScopedTool(["hugr:toolkits:read"]);
    // Coerce null into the User shape to simulate a misbehaving IdentityProvider
    const user = { id: "u-null", plan: "pro" as const, scopes: null as unknown as string[] };
    const server = createServer(makeConfig(tool, user));

    const res = await server.handleRequest(makeRequest("scoped_op"), {});
    expect(res.status).toBe(403);
    const body = await res.json() as { error: { data: { error: string } } };
    expect(body.error.data.error).toBe("forbidden");
  });
});
