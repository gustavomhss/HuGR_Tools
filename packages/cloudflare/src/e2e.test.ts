import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { handleRequest } from "./server.js";

// Mock the global fetch to intercept Cloudflare API calls
const originalFetch = globalThis.fetch;

// hugrAuthIdentity POSTs the bearer to the introspection provider /introspect as { token }. This helper
// echoes the base64 bearer back in the the introspection provider response shape { valid, tenant_id, plan },
// preserving the inline-token fixtures under the new auth provider. Returns null for
// non-introspect URLs so CF API mocks handle them.
function introspectResponse(urlStr: string, init?: RequestInit): Response | null {
  if (!urlStr.includes("/introspect")) return null;
  const token = JSON.parse((init?.body as string) ?? "{}").token as string;
  let payload: Record<string, unknown>;
  try {
    payload = JSON.parse(atob(token)) as Record<string, unknown>;
  } catch {
    return new Response(JSON.stringify({ valid: false }), { status: 200 });
  }
  return new Response(
    JSON.stringify({
      valid: true,
      tenant_id: payload["sub"] ?? payload["id"] ?? "test-user",
      plan: payload["plan"] ?? payload["tier"] ?? "free",
    }),
    { status: 200 },
  );
}

function mockCloudflareApi() {
  return vi.fn(async (url: string | URL | Request, _init?: RequestInit) => {
    const urlStr = typeof url === "string" ? url : url instanceof URL ? url.toString() : url.url;

    const intro = introspectResponse(urlStr, _init);
    if (intro) return intro;

    // /accounts/:id/ai/models/search
    if (urlStr.includes("/ai/models/search")) {
      return new Response(JSON.stringify({
        success: true,
        errors: [],
        messages: [],
        result: [
          {
            name: "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
            task: { name: "Text Generation" },
            description: "Meta Llama 3.3 70B",
            tags: ["text-generation", "meta"],
            properties: [{ property_id: "context_window", value: "128000" }],
          },
          {
            name: "@cf/baai/bge-large-en-v1.5",
            task: { name: "Text Embeddings" },
            description: "BGE Large English v1.5",
            tags: ["embeddings", "baai"],
            properties: [{ property_id: "dimensions", value: "1024" }],
          },
        ],
        result_info: { page: 1, per_page: 50, count: 2, total_count: 2 },
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    }

    // /accounts/:id/ai/finetunes
    if (urlStr.includes("/ai/finetunes")) {
      return new Response(JSON.stringify({
        success: true,
        errors: [],
        messages: [],
        result: [
          {
            id: "ft-001",
            model: "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
            name: "my-llama-finetune",
            description: "Custom fine-tuned Llama",
            created_at: "2026-03-10T00:00:00Z",
            modified_at: "2026-03-15T00:00:00Z",
          },
        ],
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    }

    // Fallback: 404
    return new Response(JSON.stringify({
      success: false,
      errors: [{ code: 7003, message: "No route for that URI" }],
      messages: [],
      result: null,
    }), { status: 404, headers: { "Content-Type": "application/json" } });
  });
}

// Pro user test fixture — base64(JSON.stringify({sub, email, plan, scopes}))
const PRO_USER_TOKEN = "eyJzdWIiOiJ0ZXN0LXVzZXIiLCJlbWFpbCI6InRlc3RAZXhhbXBsZS5jb20iLCJwbGFuIjoicHJvIiwic2NvcGVzIjpbImh1Z3I6dG9vbHMiXX0=";

// PURE BYOK: the Cloudflare token travels per-request via the CF-API-TOKEN header,
// not env. Env carries only the HuGR introspect URL.
const TEST_ENV = {
  // hugrAuthIdentity resolves the introspect URL from env; the fetch mocks above
  // intercept it and echo the base64 bearer back as claims.
  HUGR_INTROSPECT_URL: "https://auth.hugr.dev/introspect",
};

// Per-request Cloudflare BYOK token header used by every tools/call request below.
const CF_HEADERS = {
  "Content-Type": "application/json",
  "Authorization": `Bearer ${PRO_USER_TOKEN}`,
  "CF-API-TOKEN": "test-cf-token-that-is-at-least-40-characters-long",
};

describe("E2E: Full MCP tools/call flow", () => {
  let mockFetch: ReturnType<typeof mockCloudflareApi>;

  beforeEach(() => {
    mockFetch = mockCloudflareApi();
    globalThis.fetch = mockFetch;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it("complete flow: tools/call → handler → API → formatted response", async () => {
    const request = new Request("https://localhost/mcp", {
      method: "POST",
      headers: CF_HEADERS,
      body: JSON.stringify({
        jsonrpc: "2.0",
        method: "tools/call",
        params: {
          name: "cf_model_catalog_explorer",
          arguments: {
            account_id: "test-account-123",
            per_page: 50,
            page: 1,
          },
        },
        id: 1,
      }),
    });

    const response = await handleRequest(request, TEST_ENV);
    expect(response.status).toBe(200);

    const body = await response.json() as {
      jsonrpc: string;
      id: number;
      result?: {
        content: Array<{ type: string; text: string }>;
        isError: boolean;
      };
    };

    // Verify JSON-RPC structure
    expect(body.jsonrpc).toBe("2.0");
    expect(body.id).toBe(1);
    expect(body.result).toBeDefined();
    expect(body.result?.isError).toBe(false);

    // Verify content
    const text = body.result?.content[0]?.text ?? "";
    expect(text.length).toBeGreaterThan(0);
    expect(text).toContain("2 models");           // summary line
    expect(text).toContain("Text Generation");     // task type in CSV
    expect(text).toContain("llama");               // model name

    // Verify Cloudflare API was called (excluding the hugrAuth /introspect call).
    const calls = mockFetch.mock.calls;
    const urls = calls.map((c) => (typeof c[0] === "string" ? c[0] : ""));
    const cfApiUrls = urls.filter((u) => !u.includes("/introspect"));
    expect(cfApiUrls).toHaveLength(2); // models + finetunes
    expect(urls.some((u) => u.includes("/ai/models/search"))).toBe(true);
    expect(urls.some((u) => u.includes("/ai/finetunes"))).toBe(true);
  });

  it("handler enriches models with finetune data", async () => {
    const request = new Request("https://localhost/mcp", {
      method: "POST",
      headers: CF_HEADERS,
      body: JSON.stringify({
        jsonrpc: "2.0",
        method: "tools/call",
        params: {
          name: "cf_model_catalog_explorer",
          arguments: { account_id: "test-account", per_page: 50, page: 1 },
        },
        id: 2,
      }),
    });

    const response = await handleRequest(request, TEST_ENV);
    const body = await response.json() as {
      result?: { content: Array<{ type: string; text: string }> };
    };

    const text = body.result?.content[0]?.text ?? "";

    // The llama model has 1 finetune, bge has 0
    expect(text).toContain("Fine-tune Jobs");
    expect(text).toContain("1");  // llama has 1 finetune
    // Finetune details section should exist
    expect(text).toContain("my-llama-finetune");
  });

  // withRetry does 3 retries with exponential backoff on 500 errors.
  // Promise.allSettled waits for all retries to exhaust before handler can degrade.
  // Total: ~7s (1s + 2s + 4s backoff with jitter). Timeout must accommodate this.
  it("gracefully degrades when finetune API fails", { timeout: 15_000 }, async () => {
    // Override mock to fail finetunes
    globalThis.fetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const urlStr = typeof url === "string" ? url : url instanceof URL ? url.toString() : url.url;

      const intro = introspectResponse(urlStr, init);
      if (intro) return intro;

      if (urlStr.includes("/ai/models/search")) {
        return new Response(JSON.stringify({
          success: true, errors: [], messages: [],
          result: [{ name: "@cf/test/model", task: { name: "Test" }, description: "Test model", tags: [], properties: [] }],
        }), { status: 200, headers: { "Content-Type": "application/json" } });
      }

      // Finetunes: 500 error
      if (urlStr.includes("/ai/finetunes")) {
        return new Response(JSON.stringify({
          success: false, errors: [{ code: 1000, message: "server error" }], messages: [], result: null,
        }), { status: 500, headers: { "Content-Type": "application/json" } });
      }

      return new Response("", { status: 404 });
    });

    const request = new Request("https://localhost/mcp", {
      method: "POST",
      headers: CF_HEADERS,
      body: JSON.stringify({
        jsonrpc: "2.0",
        method: "tools/call",
        params: {
          name: "cf_model_catalog_explorer",
          arguments: { account_id: "test", per_page: 50, page: 1 },
        },
        id: 3,
      }),
    });

    // Should NOT throw — finetunes failure is gracefully degraded
    const response = await handleRequest(request, TEST_ENV);
    expect(response.status).toBe(200);

    const body = await response.json() as {
      result?: { content: Array<{ type: string; text: string }> };
    };
    const text = body.result?.content[0]?.text ?? "";
    expect(text).toContain("1 models"); // models still returned
  });

  it("Cloudflare API success:false returns clean ToolResult (graceful degradation)", async () => {
    globalThis.fetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const urlStr = typeof url === "string" ? url : url instanceof URL ? url.toString() : url.url;
      const intro = introspectResponse(urlStr, init);
      if (intro) return intro;
      return new Response(JSON.stringify({
        success: false,
        errors: [{ code: 9106, message: "Missing X-Auth-Key" }],
        messages: [],
        result: null,
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const request = new Request("https://localhost/mcp", {
      method: "POST",
      headers: CF_HEADERS,
      body: JSON.stringify({
        jsonrpc: "2.0",
        method: "tools/call",
        params: {
          name: "cf_model_catalog_explorer",
          arguments: { account_id: "test", per_page: 50, page: 1 },
        },
        id: 4,
      }),
    });

    const response = await handleRequest(request, TEST_ENV);
    expect(response.status).toBe(200);
    const body = await response.json() as {
      result?: { content: Array<{ type: string; text: string }>; isError: boolean };
    };
    // Graceful degradation: returns a clean ToolResult with informative message.
    // Per AUDIT-SEC 8.1 fix: isError=true distinguishes handler errors from successes
    // (the bridge needs this signal). The result is still a clean ToolResult (not a
    // JSON-RPC error envelope).
    expect(body.result).toBeDefined();
    expect(body.result?.isError).toBe(true);
    const text = body.result?.content[0]?.text ?? "";
    expect(text.length).toBeGreaterThan(0);
    // Should contain an explanation, not crash
    expect(text).toContain("cf_model_catalog_explorer");
  });
});
