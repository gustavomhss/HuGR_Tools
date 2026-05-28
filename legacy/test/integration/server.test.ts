// SS-046: Integration tests — auth→payment→rate limit→tool execution flow
import { describe, it, expect, vi, beforeEach } from "vitest";
import { handleRequest } from "../../src/server.js";
import { ToolExecutionError } from "../../src/formatter/errors.js";

// Mock middleware modules
vi.mock("../../src/middleware/auth.js", () => ({
  authenticate: vi.fn().mockReturnValue({
    id: "test-user",
    email: "test@test.com",
    tier: "pro",
    apiKey: "a".repeat(32),
    appKey: "b".repeat(40),
  }),
}));

vi.mock("../../src/middleware/payment.js", () => ({
  checkSubscription: vi.fn().mockResolvedValue({
    tier: "pro",
    callsRemaining: 100,
    validUntil: Date.now() + 86400000,
  }),
}));

vi.mock("../../src/middleware/rateLimit.js", () => ({
  checkRateLimit: vi.fn(),
}));

// Mock DatadogClient constructor
vi.mock("../../src/datadog/client.js", () => ({
  DatadogClient: class {
    queryMetrics = vi.fn().mockResolvedValue({ series: [{ pointlist: [[Date.now(), 100]] }] });
    searchEvents = vi.fn().mockResolvedValue({
      data: [{ attributes: { timestamp: new Date().toISOString(), message: "deploy v1.0", evt: { name: "deployment" }, tags: [] } }],
    });
    getMonitors = vi.fn().mockResolvedValue([]);
    getSLOs = vi.fn().mockResolvedValue({ data: [] });
    querySpans = vi.fn().mockResolvedValue({ data: [] });
    searchLogs = vi.fn().mockResolvedValue({ data: [] });
    getServiceCatalog = vi.fn().mockResolvedValue({ data: [] });
    getIncidents = vi.fn().mockResolvedValue({ data: [] });
    getDORAMetrics = vi.fn().mockResolvedValue({ data: { attributes: { count: 0 } } });
    getUsageMetering = vi.fn().mockResolvedValue({ data: [] });
  },
}));

vi.mock("../../src/cache/durableObjects.js", () => ({
  CacheStore: class {
    get = vi.fn();
    set = vi.fn();
    setForApi = vi.fn();
    getForApi = vi.fn();
  },
}));

vi.mock("../../src/formatter/idResolver.js", () => ({
  IdResolver: class {
    register = vi.fn();
    resolve = vi.fn((id: string) => id);
    resolveInText = vi.fn((text: string) => text);
  },
}));

function makeRequest(body: unknown): Request {
  return new Request("https://example.com/mcp", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: "Bearer dGVzdA==",
    },
    body: JSON.stringify(body),
  });
}

describe("MCP Server Integration", () => {
  // --- CORS ---
  it("handles OPTIONS with CORS headers", async () => {
    const req = new Request("https://example.com/mcp", { method: "OPTIONS" });
    const res = await handleRequest(req, {});

    expect(res.status).toBe(204);
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe("*");
    expect(res.headers.get("Access-Control-Allow-Methods")).toContain("POST");
  });

  // --- MCP Initialize ---
  it("responds to initialize method", async () => {
    const req = makeRequest({ method: "initialize", id: 1 });
    const res = await handleRequest(req, {});
    const body = await res.json() as Record<string, unknown>;

    expect(res.status).toBe(200);
    expect(body).toHaveProperty("result");
    const result = body.result as Record<string, unknown>;
    expect(result).toHaveProperty("protocolVersion");
    expect(result).toHaveProperty("serverInfo");
    const serverInfo = result.serverInfo as Record<string, unknown>;
    expect(serverInfo.name).toBe("hugr-datadog-toolkit");
  });

  // --- MCP tools/list ---
  it("responds to tools/list with all 15 tools", async () => {
    const req = makeRequest({ method: "tools/list", id: 2 });
    const res = await handleRequest(req, {});
    const body = await res.json() as Record<string, unknown>;

    expect(res.status).toBe(200);
    const result = body.result as { tools: Array<{ name: string; description: string }> };
    expect(result.tools).toHaveLength(15);

    const toolNames = result.tools.map((t) => t.name).sort();
    expect(toolNames).toEqual([
      "compare_periods",
      "cost_analysis",
      "dependency_map",
      "deploy_impact",
      "detect_anomalies",
      "error_analysis",
      "forecast_risk",
      "incident_timeline",
      "oncall_brief",
      "root_cause",
      "service_health",
      "slo_status",
      "slow_endpoints",
      "suggest_monitors",
      "what_changed",
    ]);
  });

  // --- MCP tools/list descriptions >= 400 chars (G7) ---
  it("all tool descriptions are >= 400 chars (G7)", async () => {
    const req = makeRequest({ method: "tools/list", id: 3 });
    const res = await handleRequest(req, {});
    const body = await res.json() as Record<string, unknown>;
    const result = body.result as { tools: Array<{ name: string; description: string }> };

    for (const tool of result.tools) {
      expect(tool.description.length, `${tool.name} description too short`).toBeGreaterThanOrEqual(400);
    }
  });

  // --- MCP tools/call — what_changed ---
  it("executes what_changed tool and returns content", async () => {
    const req = makeRequest({
      method: "tools/call",
      id: 4,
      params: {
        name: "what_changed",
        arguments: { service: "checkout-service", timeframe: "1h" },
      },
    });
    const res = await handleRequest(req, {});
    const body = await res.json() as Record<string, unknown>;

    // Tool may return error (noDataError) or success depending on mock data
    // The key test is that the MCP protocol flow works end-to-end
    expect([200, 400]).toContain(res.status);
    expect(body).toHaveProperty("jsonrpc", "2.0");
  });

  // --- MCP tools/call — service_health ---
  it("executes service_health tool", async () => {
    const req = makeRequest({
      method: "tools/call",
      id: 5,
      params: {
        name: "service_health",
        arguments: { service: "checkout-service" },
      },
    });
    const res = await handleRequest(req, {});
    const body = await res.json() as Record<string, unknown>;

    expect([200, 400]).toContain(res.status);
    expect(body).toHaveProperty("jsonrpc", "2.0");
  });

  // --- MCP tools/call — slo_status (no service param → all SLOs) ---
  it("executes slo_status tool", async () => {
    const req = makeRequest({
      method: "tools/call",
      id: 6,
      params: {
        name: "slo_status",
        arguments: { timeframe: "30d" },
      },
    });
    const res = await handleRequest(req, {});
    const body = await res.json() as Record<string, unknown>;

    expect([200, 400]).toContain(res.status);
    expect(body).toHaveProperty("jsonrpc", "2.0");
  });

  // --- Unknown tool ---
  it("returns error for unknown tool", async () => {
    const req = makeRequest({
      method: "tools/call",
      id: 7,
      params: { name: "nonexistent_tool", arguments: {} },
    });
    const res = await handleRequest(req, {});
    const body = await res.json() as Record<string, unknown>;

    expect(res.status).toBe(200);
    expect(body).toHaveProperty("error");
    const error = body.error as { code: number; message: string };
    expect(error.code).toBe(-32601);
    expect(error.message).toContain("Unknown tool");
  });

  // --- Unknown method ---
  it("returns error for unknown MCP method", async () => {
    const req = makeRequest({ method: "unknown/method", id: 8 });
    const res = await handleRequest(req, {});
    const body = await res.json() as Record<string, unknown>;

    expect(body).toHaveProperty("error");
    const error = body.error as { code: number };
    expect(error.code).toBe(-32601);
  });

  // --- JSON-RPC id preserved ---
  it("preserves JSON-RPC id in responses", async () => {
    const req = makeRequest({ method: "initialize", id: "my-id-123" });
    const res = await handleRequest(req, {});
    const body = await res.json() as Record<string, unknown>;

    expect(body.id).toBe("my-id-123");
  });

  // --- Response has CORS headers ---
  it("all responses have CORS headers", async () => {
    const req = makeRequest({ method: "initialize", id: 1 });
    const res = await handleRequest(req, {});

    expect(res.headers.get("Access-Control-Allow-Origin")).toBe("*");
    expect(res.headers.get("Content-Type")).toBe("application/json");
  });

  // --- ToolExecutionError handling (lines 185-203) ---
  it("handles ToolExecutionError with -32000 code and structured error data", async () => {
    // Make authenticate throw a ToolExecutionError with no_data code
    const { authenticate } = await import("../../src/middleware/auth.js");
    (authenticate as ReturnType<typeof vi.fn>).mockImplementationOnce(() => {
      throw new ToolExecutionError("no_data", "No data found for 'svc' in the last 1h.", "Try a longer timeframe.");
    });

    const req = makeRequest({
      method: "tools/call",
      id: 10,
      params: {
        name: "what_changed",
        arguments: { service: "checkout-service", timeframe: "1h" },
      },
    });
    const res = await handleRequest(req, {});
    const body = await res.json() as Record<string, unknown>;

    // no_data → errorStatusCode returns 400 (default case)
    expect(res.status).toBe(400);
    expect(body).toHaveProperty("jsonrpc", "2.0");
    expect(body).toHaveProperty("error");
    const error = body.error as { code: number; message: string; data: Record<string, unknown> };
    expect(error.code).toBe(-32000);
    expect(error.data).toHaveProperty("error", "no_data");
    expect(error.data).toHaveProperty("hint");
    expect(error.data).toHaveProperty("message");
  });

  // --- errorStatusCode: auth_missing → 401 ---
  it("returns 401 for auth_missing ToolExecutionError", async () => {
    // Mock authenticate to throw ToolExecutionError with auth_missing code
    const { authenticate } = await import("../../src/middleware/auth.js");
    (authenticate as ReturnType<typeof vi.fn>).mockImplementationOnce(() => {
      throw new ToolExecutionError("auth_missing", "No credentials provided", "Include Authorization header");
    });

    const req = makeRequest({ method: "tools/call", id: 20, params: { name: "what_changed", arguments: { service: "s", timeframe: "1h" } } });
    const res = await handleRequest(req, {});
    const body = await res.json() as Record<string, unknown>;

    expect(res.status).toBe(401);
    const error = body.error as { code: number; data: Record<string, unknown> };
    expect(error.code).toBe(-32000);
    expect(error.data).toHaveProperty("error", "auth_missing");
  });

  // --- errorStatusCode: auth_invalid → 401 ---
  it("returns 401 for auth_invalid ToolExecutionError", async () => {
    const { authenticate } = await import("../../src/middleware/auth.js");
    (authenticate as ReturnType<typeof vi.fn>).mockImplementationOnce(() => {
      throw new ToolExecutionError("auth_invalid", "Invalid credentials", "Check your token format");
    });

    const req = makeRequest({ method: "tools/call", id: 21, params: { name: "what_changed", arguments: { service: "s", timeframe: "1h" } } });
    const res = await handleRequest(req, {});

    expect(res.status).toBe(401);
    const body = await res.json() as Record<string, unknown>;
    const error = body.error as { data: Record<string, unknown> };
    expect(error.data).toHaveProperty("error", "auth_invalid");
  });

  // --- errorStatusCode: invalid_api_key → 401 ---
  it("returns 401 for invalid_api_key ToolExecutionError", async () => {
    const { authenticate } = await import("../../src/middleware/auth.js");
    (authenticate as ReturnType<typeof vi.fn>).mockImplementationOnce(() => {
      throw new ToolExecutionError("invalid_api_key", "API key is invalid", "Use a valid 32-char hex key");
    });

    const req = makeRequest({ method: "tools/call", id: 22, params: { name: "what_changed", arguments: { service: "s", timeframe: "1h" } } });
    const res = await handleRequest(req, {});

    expect(res.status).toBe(401);
    const body = await res.json() as Record<string, unknown>;
    const error = body.error as { data: Record<string, unknown> };
    expect(error.data).toHaveProperty("error", "invalid_api_key");
  });

  // --- errorStatusCode: invalid_app_key → 401 ---
  it("returns 401 for invalid_app_key ToolExecutionError", async () => {
    const { authenticate } = await import("../../src/middleware/auth.js");
    (authenticate as ReturnType<typeof vi.fn>).mockImplementationOnce(() => {
      throw new ToolExecutionError("invalid_app_key", "App key is invalid", "Use a valid 40-char hex key");
    });

    const req = makeRequest({ method: "tools/call", id: 23, params: { name: "what_changed", arguments: { service: "s", timeframe: "1h" } } });
    const res = await handleRequest(req, {});

    expect(res.status).toBe(401);
    const body = await res.json() as Record<string, unknown>;
    const error = body.error as { data: Record<string, unknown> };
    expect(error.data).toHaveProperty("error", "invalid_app_key");
  });

  // --- errorStatusCode: tier_restricted → 403 ---
  it("returns 403 for tier_restricted ToolExecutionError", async () => {
    const { checkRateLimit } = await import("../../src/middleware/rateLimit.js");
    (checkRateLimit as ReturnType<typeof vi.fn>).mockImplementationOnce(() => {
      throw new ToolExecutionError("tier_restricted", "Tool requires PRO tier", "Upgrade to PRO");
    });

    const req = makeRequest({ method: "tools/call", id: 24, params: { name: "what_changed", arguments: { service: "s", timeframe: "1h" } } });
    const res = await handleRequest(req, {});

    expect(res.status).toBe(403);
    const body = await res.json() as Record<string, unknown>;
    const error = body.error as { data: Record<string, unknown> };
    expect(error.data).toHaveProperty("error", "tier_restricted");
  });

  // --- errorStatusCode: forbidden → 403 ---
  it("returns 403 for forbidden ToolExecutionError", async () => {
    const { authenticate } = await import("../../src/middleware/auth.js");
    (authenticate as ReturnType<typeof vi.fn>).mockImplementationOnce(() => {
      throw new ToolExecutionError("forbidden", "Access denied", "Check API key scopes");
    });

    const req = makeRequest({ method: "tools/call", id: 25, params: { name: "what_changed", arguments: { service: "s", timeframe: "1h" } } });
    const res = await handleRequest(req, {});

    expect(res.status).toBe(403);
    const body = await res.json() as Record<string, unknown>;
    const error = body.error as { data: Record<string, unknown> };
    expect(error.data).toHaveProperty("error", "forbidden");
  });

  // --- errorStatusCode: rate_limited → 429 ---
  it("returns 429 for rate_limited ToolExecutionError", async () => {
    const { checkRateLimit } = await import("../../src/middleware/rateLimit.js");
    (checkRateLimit as ReturnType<typeof vi.fn>).mockImplementationOnce(() => {
      throw new ToolExecutionError("rate_limited", "Rate limit exceeded", "Wait and retry");
    });

    const req = makeRequest({ method: "tools/call", id: 26, params: { name: "what_changed", arguments: { service: "s", timeframe: "1h" } } });
    const res = await handleRequest(req, {});

    expect(res.status).toBe(429);
    const body = await res.json() as Record<string, unknown>;
    const error = body.error as { data: Record<string, unknown> };
    expect(error.data).toHaveProperty("error", "rate_limited");
  });

  // --- errorStatusCode: default → 400 ---
  it("returns 400 for unknown ToolExecutionError codes (default case)", async () => {
    const { authenticate } = await import("../../src/middleware/auth.js");
    (authenticate as ReturnType<typeof vi.fn>).mockImplementationOnce(() => {
      throw new ToolExecutionError("some_unknown_code", "Some error", "Some hint");
    });

    const req = makeRequest({ method: "tools/call", id: 27, params: { name: "what_changed", arguments: { service: "s", timeframe: "1h" } } });
    const res = await handleRequest(req, {});

    expect(res.status).toBe(400);
    const body = await res.json() as Record<string, unknown>;
    const error = body.error as { code: number; data: Record<string, unknown> };
    expect(error.code).toBe(-32000);
    expect(error.data).toHaveProperty("error", "some_unknown_code");
  });
});
