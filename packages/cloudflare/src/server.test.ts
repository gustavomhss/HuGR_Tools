import { describe, it, expect, vi, beforeEach } from "vitest";
import { handleRequest, health } from "./server.js";

// Helper: build a mock Request
// Test auth: base64-encoded JSON fixture for a pro user (no dev-mode bypass needed).
// btoa(JSON.stringify({ sub: "test-user", email: "test@example.com", plan: "pro", scopes: ["hugr:tools"] }))
const PRO_USER_TOKEN = "eyJzdWIiOiJ0ZXN0LXVzZXIiLCJlbWFpbCI6InRlc3RAZXhhbXBsZS5jb20iLCJwbGFuIjoicHJvIiwic2NvcGVzIjpbImh1Z3I6dG9vbHMiXX0=";
const DEV_AUTH = { Authorization: `Bearer ${PRO_USER_TOKEN}` };

function mockRequest(
  body: Record<string, unknown>,
  headers?: Record<string, string>,
  method = "POST",
): Request {
  const envelope = body.jsonrpc ? body : { jsonrpc: "2.0", ...body };
  return new Request("https://localhost/mcp", {
    method,
    headers: {
      "Content-Type": "application/json",
      ...DEV_AUTH,
      ...headers,
    },
    body: JSON.stringify(envelope),
  });
}

// Helper: parse JSON-RPC response
async function parseResponse(response: Response): Promise<unknown> {
  return response.json();
}

const INTROSPECT_URL = "https://auth.hugr.dev/introspect";

const TEST_ENV = {
  CLOUDFLARE_API_TOKEN: "test-token-that-is-at-least-40-characters-long",
  // hugrAuthIdentity resolves the introspect URL from env (lazy — CF Workers have no
  // env at module top-level). The fetch stub below maps the base64 bearer → claims.
  HUGR_INTROSPECT_URL: INTROSPECT_URL,
};

// Env for the header-only-token cases (provider token via CF-API-TOKEN header).
const INTROSPECT_ENV = { HUGR_INTROSPECT_URL: INTROSPECT_URL };

// Stub global fetch so /introspect echoes the base64 bearer as introspect claims —
// this preserves the inline-token test fixtures (pro vs free) under hugrAuthIdentity.
// Non-introspect calls (e.g. the real Cloudflare API) throw, mirroring a fake-token
// upstream failure (status ≠ 403), which the free-tool test relies on.
beforeEach(() => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: unknown, init?: { body?: string }) => {
      const url = typeof input === "string" ? input : (input as Request).url;
      if (url.includes("/introspect")) {
        const key = JSON.parse(init?.body ?? "{}").key as string;
        let payload: Record<string, unknown>;
        try {
          payload = JSON.parse(atob(key)) as Record<string, unknown>;
        } catch {
          return new Response(JSON.stringify({ active: false }), { status: 200 });
        }
        return new Response(
          JSON.stringify({
            active: true,
            claims: {
              client_id: payload["sub"] ?? payload["id"] ?? "test-user",
              plan: payload["plan"] ?? payload["tier"] ?? "free",
              scopes: payload["scopes"] ?? [],
              ...payload,
            },
          }),
          { status: 200 },
        );
      }
      // Non-introspect (real Cloudflare API) call with a fake token: return a
      // success:false 200 so the handler degrades gracefully (no network-error
      // retry/backoff). Keeps "free tool" tests off the 403 tier path.
      return new Response(
        JSON.stringify({ success: false, errors: [{ code: 9106, message: "fake token" }], messages: [], result: null }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }),
  );
});

describe("handleRequest — MCP protocol", () => {
  it("responds to OPTIONS with 403 (corsOrigins:[] blocks all cross-origin preflight)", async () => {
    // corsOrigins:[] — server-to-server worker, no browser callers allowed.
    // Any Origin header (or missing Origin) is rejected at preflight.
    const req = new Request("https://localhost/mcp", {
      method: "OPTIONS",
      headers: { "Origin": "https://attacker.example.com" },
    });
    const res = await handleRequest(req, {});
    expect(res.status).toBe(403);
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
  it("accepts valid pro user token", async () => {
    const req = mockRequest({ method: "initialize", id: 1 });
    const res = await handleRequest(req, TEST_ENV);
    expect(res.status).toBe(200);
  });

  it("returns 401 when no HuGR API key provided", async () => {
    const req = new Request("https://localhost/mcp", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", method: "tools/list", id: 1 }),
    });
    const res = await handleRequest(req, { CLOUDFLARE_API_TOKEN: "test-cf-token-long-enough" });
    expect(res.status).toBe(401);
    const body = await parseResponse(res) as { error?: { data?: { error?: string } } };
    expect(body.error?.data?.error).toBe("auth_missing");
  });

  it("rejects empty Bearer token", async () => {
    const req = new Request("https://localhost/mcp", {
      method: "POST",
      headers: { "Content-Type": "application/json", "Authorization": "Bearer " },
      body: JSON.stringify({ jsonrpc: "2.0", method: "tools/list", id: 1 }),
    });
    const res = await handleRequest(req, { CLOUDFLARE_API_TOKEN: "test-cf-token-long-enough" });
    expect(res.status).toBe(401);
  });

  it("returns 403 when free user calls premium tool", async () => {
    // Create a free-tier user token
    const freeToken = btoa(JSON.stringify({ sub: "user1", email: "free@test.com", tier: "free" }));
    const req = new Request("https://localhost/mcp", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${freeToken}`,
        "CF-API-TOKEN": "test-cf-token-long-enough-for-validation",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        method: "tools/call",
        params: { name: "cf_emergency_network_triage", arguments: { account_id: "test" } },
        id: 1,
      }),
    });
    const res = await handleRequest(req, INTROSPECT_ENV);
    expect(res.status).toBe(403);
    const body = await parseResponse(res) as { error?: { data?: { error?: string } } };
    expect(body.error?.data?.error).toBe("tier_restricted");
  });

  it("allows free user to call free tool", async () => {
    const freeToken = btoa(JSON.stringify({ sub: "user1", email: "free@test.com", tier: "free" }));
    const req = new Request("https://localhost/mcp", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${freeToken}`,
        "CF-API-TOKEN": "test-cf-token-long-enough-for-validation",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        method: "tools/call",
        params: { name: "cf_model_catalog_explorer", arguments: { account_id: "test" } },
        id: 2,
      }),
    });
    // Will fail at Cloudflare API level (fake token), but should NOT fail at tier check
    const res = await handleRequest(req, INTROSPECT_ENV);
    // Not 403 = tier check passed (might be 400/500 from API, but not 403)
    expect(res.status).not.toBe(403);
  });
});

describe("handleRequest — wallet routing (CLOUDFLARE_API_BASE)", () => {
  // Capture the upstream (non-introspect) fetch URL so we can assert the worker
  // talks to whatever base CLOUDFLARE_API_BASE points at — the mechanism that lets
  // a `hugrw_` token route through the a credential proxy instead of api.cloudflare.com.
  function spyUpstream(): { urls: string[] } {
    const urls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: unknown, init?: { body?: string }) => {
        const url = typeof input === "string" ? input : (input as Request).url;
        if (url.includes("/introspect")) {
          const key = JSON.parse(init?.body ?? "{}").key as string;
          const payload = JSON.parse(atob(key)) as Record<string, unknown>;
          return new Response(
            JSON.stringify({ active: true, claims: { client_id: payload["sub"] ?? "u", plan: payload["plan"] ?? "free", scopes: payload["scopes"] ?? [], ...payload } }),
            { status: 200 },
          );
        }
        urls.push(url);
        return new Response(JSON.stringify({ success: true, errors: [], messages: [], result: [] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }),
    );
    return { urls };
  }

  it("routes upstream calls through CLOUDFLARE_API_BASE when set (credential proxy)", async () => {
    const cap = spyUpstream();
    const req = mockRequest({
      method: "tools/call",
      params: { name: "cf_model_catalog_explorer", arguments: { account_id: "test" } },
      id: 7,
    });
    await handleRequest(req, { ...TEST_ENV, CLOUDFLARE_API_BASE: "https://api.example.com" });
    expect(cap.urls.length).toBeGreaterThan(0);
    expect(cap.urls.every((u) => u.startsWith("https://api.example.com/"))).toBe(true);
    expect(cap.urls.some((u) => u.startsWith("https://api.cloudflare.com"))).toBe(false);
  });

  it("defaults to api.cloudflare.com when CLOUDFLARE_API_BASE is unset", async () => {
    const cap = spyUpstream();
    const req = mockRequest({
      method: "tools/call",
      params: { name: "cf_model_catalog_explorer", arguments: { account_id: "test" } },
      id: 8,
    });
    await handleRequest(req, TEST_ENV);
    expect(cap.urls.length).toBeGreaterThan(0);
    expect(cap.urls.every((u) => u.startsWith("https://api.cloudflare.com/client/v4/"))).toBe(true);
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

describe("GET /healthz — cloudflare server", () => {
  it("returns 200 with expected JSON shape (shallow)", async () => {
    const req = new Request("https://localhost/healthz");
    const res = await health(req);
    expect(res.status).toBe(200);
    const body = await res.json() as Record<string, unknown>;
    expect(body.status).toBe("ok");
    expect(body.server).toBe("hugr-cloudflare");
    expect(body.version).toBe("1.0.0");
    expect(typeof body.toolCount).toBe("number");
    expect(body.toolCount).toBe(84);
    expect(typeof body.uptime_s).toBe("number");
  });

  it("returns 200 with providerPing skipped for deep=1 (no pingProvider configured)", async () => {
    const req = new Request("https://localhost/healthz?deep=1");
    const res = await health(req);
    expect(res.status).toBe(200);
    const body = await res.json() as Record<string, unknown>;
    expect(body.status).toBe("ok");
    // No pingProvider registered, so providerPing is absent
    expect(body.providerPing).toBeUndefined();
  });
});
