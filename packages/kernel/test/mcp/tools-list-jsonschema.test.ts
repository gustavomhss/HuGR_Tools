/**
 * Kernel tools/list JSON Schema tests — Codex Foundation F2 (HIGH).
 * Verifies that tools/list returns inputSchema as valid JSON Schema
 * (no Zod internals in the serialized output).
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
  return { id: "u-jsonschema", plan: "pro", scopes: ["hugr:tools"] };
}

function makeIdentity(): IdentityProvider {
  return { authenticate: async () => makeUser() };
}

function makeConfig(tools: ToolModule[]): ServerConfig<unknown> {
  return {
    name: "jsonschema-test-server",
    version: "1.0.0",
    identity: makeIdentity(),
    tools,
    buildProvider: () => ({}),
  };
}

function makeListRequest(): Request {
  return new Request("https://mcp.example.com", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
  });
}

// A tool with a meaningful schema to verify JSON Schema output
const sampleTool: ToolModule = {
  name: "sample_tool",
  description: "A tool with a structured input schema",
  schema: z.object({
    query: z.string().describe("Search query string"),
    limit: z.number().int().min(1).max(100).optional(),
    tags: z.array(z.string()).optional(),
  }),
  handler: async () => ({ content: "result" }),
};

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("tools/list inputSchema is JSON Schema", () => {
  it("tools/list returns inputSchema as JSON Schema (draft 2020-12)", async () => {
    const server = createServer(makeConfig([sampleTool]));

    const res = await server.handleRequest(makeListRequest(), {});
    expect(res.status).toBe(200);
    const body = await res.json() as { result: { tools: Array<{ name: string; inputSchema: Record<string, unknown> }> } };
    const tool = body.result.tools[0];
    expect(tool).toBeDefined();
    expect(tool!.name).toBe("sample_tool");

    const schema = tool!.inputSchema;
    // Must be a plain object with standard JSON Schema fields
    expect(typeof schema).toBe("object");
    expect(schema).not.toBeNull();

    // JSON Schema draft 2020-12 produces a "type" or "$schema" property
    // and "properties" for object schemas
    expect(schema["type"]).toBe("object");
    expect(schema["properties"]).toBeDefined();
    expect(typeof schema["properties"]).toBe("object");
  });

  it("JSON.parse(JSON.stringify(inputSchema)) survives round-trip without Zod internals", async () => {
    const server = createServer(makeConfig([sampleTool]));

    const res = await server.handleRequest(makeListRequest(), {});
    expect(res.status).toBe(200);
    const body = await res.json() as { result: { tools: Array<{ name: string; inputSchema: unknown }> } };
    const tool = body.result.tools[0];
    expect(tool).toBeDefined();

    // Round-trip through JSON serialization
    const rawSchema = tool!.inputSchema;
    const serialized = JSON.stringify(rawSchema);
    const parsed = JSON.parse(serialized) as Record<string, unknown>;

    // Must NOT contain Zod internal fields
    const serializedStr = JSON.stringify(parsed);
    expect(serializedStr).not.toContain("_def");
    expect(serializedStr).not.toContain("_zod");
    expect(serializedStr).not.toContain("~standard");
    expect(serializedStr).not.toContain("typeName");

    // Must contain valid JSON Schema structure
    expect(parsed["type"]).toBe("object");
    expect(parsed["properties"]).toBeDefined();
  });
});
