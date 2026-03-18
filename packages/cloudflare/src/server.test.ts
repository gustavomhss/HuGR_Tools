import { describe, it, expect, vi, beforeEach } from "vitest";
import { handleRequest } from "./server.js";

// Helper: build a mock Request
function mockRequest(
  body: unknown,
  headers?: Record<string, string>,
  method = "POST",
): Request {
  return new Request("https://localhost/mcp", {
    method,
    headers: {
      "Content-Type": "application/json",
      ...headers,
    },
    body: JSON.stringify(body),
  });
}

// Helper: parse JSON-RPC response
async function parseResponse(response: Response): Promise<unknown> {
  return response.json();
}

const TEST_ENV = { CLOUDFLARE_API_TOKEN: "test-token-that-is-at-least-40-characters-long" };

describe("handleRequest — MCP protocol", () => {
  it("responds to OPTIONS with CORS headers", async () => {
    const req = new Request("https://localhost/mcp", { method: "OPTIONS" });
    const res = await handleRequest(req, {});
    expect(res.status).toBe(204);
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe("*");
    expect(res.headers.get("Access-Control-Allow-Methods")).toBe("POST, OPTIONS");
  });

  it("handles 'initialize' method", async () => {
    const req = mockRequest({ method: "initialize", id: 1 }, {}, "POST");
    const res = await handleRequest(req, TEST_ENV);
    const body = await parseResponse(res) as { result?: { protocolVersion?: string; serverInfo?: { name?: string } } };
    expect(res.status).toBe(200);
    expect(body.result?.protocolVersion).toBe("2024-11-05");
    expect(body.result?.serverInfo?.name).toBe("hugr-cloudflare");
  });

  it("handles 'tools/list' method", async () => {
    const req = mockRequest({ method: "tools/list", id: 2 }, {}, "POST");
    const res = await handleRequest(req, TEST_ENV);
    const body = await parseResponse(res) as { result?: { tools?: Array<{ name: string }> } };
    expect(res.status).toBe(200);
    const tools = body.result?.tools ?? [];
    expect(tools.length).toBe(84);
    const toolNames = tools.map((t: { name: string }) => t.name);
    expect(toolNames).toContain("cf_model_catalog_explorer");
    expect(toolNames).toContain("cf_zone_readiness_check");
    expect(toolNames).toContain("cf_waf_incident_triage");
  });

  it("returns error for unknown tool", async () => {
    const req = mockRequest({
      method: "tools/call",
      params: { name: "nonexistent_tool", arguments: {} },
      id: 3,
    });
    const res = await handleRequest(req, TEST_ENV);
    const body = await parseResponse(res) as { error?: { message?: string } };
    expect(body.error?.message).toContain("Unknown tool");
  });

  it("returns error for unknown method", async () => {
    const req = mockRequest({ method: "unknown/method", id: 4 });
    const res = await handleRequest(req, TEST_ENV);
    const body = await parseResponse(res) as { error?: { message?: string } };
    expect(body.error?.message).toContain("Method not found");
  });
});

describe("handleRequest — auth", () => {
  it("extracts token from Authorization: Bearer header", async () => {
    const req = mockRequest({ method: "initialize", id: 1 }, {
      Authorization: "Bearer valid-token-at-least-40-characters-long-here",
    });
    const res = await handleRequest(req, {});
    expect(res.status).toBe(200);
  });

  it("extracts token from CF-API-TOKEN header", async () => {
    const req = mockRequest({ method: "initialize", id: 1 }, {
      "CF-API-TOKEN": "valid-token-at-least-40-characters-long-here",
    });
    const res = await handleRequest(req, {});
    expect(res.status).toBe(200);
  });

  it("falls back to env CLOUDFLARE_API_TOKEN", async () => {
    const req = mockRequest({ method: "initialize", id: 1 });
    const res = await handleRequest(req, TEST_ENV);
    expect(res.status).toBe(200);
  });

  it("returns 401 when no token provided", async () => {
    const req = mockRequest({ method: "tools/list", id: 1 });
    const res = await handleRequest(req, {});
    expect(res.status).toBe(401);
    const body = await parseResponse(res) as { error?: { data?: { error?: string } } };
    expect(body.error?.data?.error).toBe("auth_missing");
  });

  it("rejects empty Bearer token", async () => {
    const req = mockRequest({ method: "tools/list", id: 1 }, {
      Authorization: "Bearer ",
    });
    const res = await handleRequest(req, {});
    expect(res.status).toBe(401);
  });
});

describe("handleRequest — Zod validation", () => {
  it("returns 400 for invalid tool params", async () => {
    const req = mockRequest({
      method: "tools/call",
      params: {
        name: "cf_model_catalog_explorer",
        arguments: { /* missing required account_id */ },
      },
      id: 5,
    });
    const res = await handleRequest(req, TEST_ENV);
    expect(res.status).toBe(400);
    const body = await parseResponse(res) as { error?: { message?: string; data?: { error?: string } } };
    expect(body.error?.data?.error).toBe("invalid_params");
    expect(body.error?.message).toContain("account_id");
  });
});

describe("handleRequest — error handling", () => {
  it("handles invalid JSON body gracefully", async () => {
    const req = new Request("https://localhost/mcp", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "not json{{{",
    });
    const res = await handleRequest(req, TEST_ENV);
    const body = await parseResponse(res) as { error?: { code?: number; data?: { error?: string } } };
    // Should be JSON parse error (code -32700) or catch-all
    expect(body.error).toBeDefined();
  });

  it("preserves request ID in error responses", async () => {
    const req = mockRequest({
      method: "tools/call",
      params: { name: "cf_model_catalog_explorer", arguments: {} },
      id: 42,
    });
    const res = await handleRequest(req, TEST_ENV);
    const body = await parseResponse(res) as { id?: number };
    // Zod error should preserve the id=42
    expect(body.id).toBe(42);
  });
});
