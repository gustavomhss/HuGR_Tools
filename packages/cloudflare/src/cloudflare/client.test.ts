import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { CloudflareClient } from "./client.js";
import { ToolExecutionError } from "../formatter/errors.js";

const VALID_TOKEN = "test-token-that-is-definitely-long-enough-for-validation";

function mockFetchSuccess(result: unknown = [], resultInfo?: unknown) {
  return vi.fn().mockResolvedValue(
    new Response(JSON.stringify({
      success: true,
      errors: [],
      messages: [],
      result,
      result_info: resultInfo,
    }), { status: 200, headers: { "Content-Type": "application/json" } }),
  );
}

function mockFetchError(status: number, statusText: string, errors?: Array<{ message: string }>) {
  return vi.fn().mockResolvedValue(
    new Response(JSON.stringify({
      success: false,
      errors: errors ?? [{ code: status, message: statusText }],
      messages: [],
      result: null,
    }), { status, statusText, headers: { "Content-Type": "application/json" } }),
  );
}

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
});

// === Constructor ===

describe("CloudflareClient constructor", () => {
  it("rejects empty token", () => {
    expect(() => new CloudflareClient({ apiToken: "" }))
      .toThrow(ToolExecutionError);
  });

  it("rejects short token (< 10 chars)", () => {
    expect(() => new CloudflareClient({ apiToken: "abc" }))
      .toThrow(ToolExecutionError);
  });

  it("accepts valid token", () => {
    expect(() => new CloudflareClient({ apiToken: VALID_TOKEN })).not.toThrow();
  });

  it("uses CF_API_BASE by default", async () => {
    const mock = mockFetchSuccess();
    globalThis.fetch = mock;
    const client = new CloudflareClient({ apiToken: VALID_TOKEN });
    await client.get("/zones");
    const calledUrl = mock.mock.calls[0]?.[0] as string;
    expect(calledUrl).toContain("api.cloudflare.com/client/v4/zones");
  });

  it("uses custom apiBase when provided", async () => {
    const mock = mockFetchSuccess();
    globalThis.fetch = mock;
    const client = new CloudflareClient({ apiToken: VALID_TOKEN, apiBase: "https://custom.api.com/v1" });
    await client.get("/test");
    const calledUrl = mock.mock.calls[0]?.[0] as string;
    expect(calledUrl).toContain("custom.api.com/v1/test");
  });
});

// === URL construction ===

describe("URL construction", () => {
  it("handles path with leading slash", async () => {
    const mock = mockFetchSuccess();
    globalThis.fetch = mock;
    const client = new CloudflareClient({ apiToken: VALID_TOKEN, apiBase: "https://api.test.com" });
    await client.get("/zones");
    expect(mock.mock.calls[0]?.[0]).toBe("https://api.test.com/zones");
  });

  it("handles path without leading slash", async () => {
    const mock = mockFetchSuccess();
    globalThis.fetch = mock;
    const client = new CloudflareClient({ apiToken: VALID_TOKEN, apiBase: "https://api.test.com" });
    await client.get("zones");
    expect(mock.mock.calls[0]?.[0]).toBe("https://api.test.com/zones");
  });

  it("handles apiBase with trailing slash", async () => {
    const mock = mockFetchSuccess();
    globalThis.fetch = mock;
    const client = new CloudflareClient({ apiToken: VALID_TOKEN, apiBase: "https://api.test.com/" });
    await client.get("/zones");
    expect(mock.mock.calls[0]?.[0]).toBe("https://api.test.com/zones");
  });

  it("appends query params", async () => {
    const mock = mockFetchSuccess();
    globalThis.fetch = mock;
    const client = new CloudflareClient({ apiToken: VALID_TOKEN, apiBase: "https://api.test.com" });
    await client.get("/zones", { page: "2", per_page: "10" });
    const calledUrl = mock.mock.calls[0]?.[0] as string;
    expect(calledUrl).toContain("page=2");
    expect(calledUrl).toContain("per_page=10");
  });
});

// === HTTP methods ===

describe("HTTP methods", () => {
  it("GET sends correct method and auth header", async () => {
    const mock = mockFetchSuccess();
    globalThis.fetch = mock;
    const client = new CloudflareClient({ apiToken: VALID_TOKEN, apiBase: "https://api.test.com" });
    await client.get("/zones");
    const init = mock.mock.calls[0]?.[1] as RequestInit;
    expect(init.method).toBe("GET");
    expect((init.headers as Record<string, string>)["Authorization"]).toBe(`Bearer ${VALID_TOKEN}`);
  });

  it("POST sends body as JSON", async () => {
    const mock = mockFetchSuccess();
    globalThis.fetch = mock;
    const client = new CloudflareClient({ apiToken: VALID_TOKEN, apiBase: "https://api.test.com" });
    await client.post("/search", { query: "test" });
    const init = mock.mock.calls[0]?.[1] as RequestInit;
    expect(init.method).toBe("POST");
    expect(init.body).toBe('{"query":"test"}');
  });

  it("PUT sends body as JSON", async () => {
    const mock = mockFetchSuccess();
    globalThis.fetch = mock;
    const client = new CloudflareClient({ apiToken: VALID_TOKEN, apiBase: "https://api.test.com" });
    await client.put("/resource", { name: "x" });
    const init = mock.mock.calls[0]?.[1] as RequestInit;
    expect(init.method).toBe("PUT");
    expect(init.body).toBe('{"name":"x"}');
  });

  it("PATCH sends body as JSON", async () => {
    const mock = mockFetchSuccess();
    globalThis.fetch = mock;
    const client = new CloudflareClient({ apiToken: VALID_TOKEN, apiBase: "https://api.test.com" });
    await client.patch("/resource", { name: "y" });
    const init = mock.mock.calls[0]?.[1] as RequestInit;
    expect(init.method).toBe("PATCH");
    expect(init.body).toBe('{"name":"y"}');
  });

  it("DELETE sends correct method without body", async () => {
    const mock = mockFetchSuccess();
    globalThis.fetch = mock;
    const client = new CloudflareClient({ apiToken: VALID_TOKEN, apiBase: "https://api.test.com" });
    await client.delete("/resource");
    const init = mock.mock.calls[0]?.[1] as RequestInit;
    expect(init.method).toBe("DELETE");
    expect(init.body).toBeUndefined();
  });

  it("GET does not send body even if it has params", async () => {
    const mock = mockFetchSuccess();
    globalThis.fetch = mock;
    const client = new CloudflareClient({ apiToken: VALID_TOKEN, apiBase: "https://api.test.com" });
    await client.get("/zones", { page: "1" });
    const init = mock.mock.calls[0]?.[1] as RequestInit;
    expect(init.body).toBeUndefined();
  });
});

// === Response handling ===

describe("Response handling", () => {
  it("returns CloudflareResponse on success", async () => {
    globalThis.fetch = mockFetchSuccess([{ id: "z1", name: "example.com" }], { page: 1, total_count: 1 });
    const client = new CloudflareClient({ apiToken: VALID_TOKEN, apiBase: "https://api.test.com" });
    const response = await client.get<Array<{ id: string; name: string }>>("/zones");
    expect(response.success).toBe(true);
    expect(response.result).toHaveLength(1);
    expect(response.result[0]?.name).toBe("example.com");
    expect(response.result_info?.total_count).toBe(1);
  });

  it("throws ToolExecutionError on success:false (non-retryable)", async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({
        success: false,
        errors: [{ code: 9106, message: "Missing X-Auth-Key" }],
        messages: [],
        result: null,
      }), { status: 200, headers: { "Content-Type": "application/json" } }),
    );
    const client = new CloudflareClient({ apiToken: VALID_TOKEN, apiBase: "https://api.test.com" });
    await expect(client.get("/zones")).rejects.toThrow(ToolExecutionError);
    // Should NOT retry (only 1 fetch call)
    expect(globalThis.fetch).toHaveBeenCalledTimes(1);
  });

  it("throws Error on HTTP 4xx (non-retryable)", async () => {
    globalThis.fetch = mockFetchError(403, "Forbidden");
    const client = new CloudflareClient({ apiToken: VALID_TOKEN, apiBase: "https://api.test.com" });
    await expect(client.get("/zones")).rejects.toThrow("403");
    expect(globalThis.fetch).toHaveBeenCalledTimes(1); // no retry on 403
  });

  it("retries on HTTP 429 then succeeds", async () => {
    const mock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({
        success: false, errors: [{ code: 429, message: "rate limited" }], messages: [], result: null,
      }), { status: 429, statusText: "Too Many Requests" }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        success: true, errors: [], messages: [], result: [],
      }), { status: 200 }));
    globalThis.fetch = mock;
    const client = new CloudflareClient({ apiToken: VALID_TOKEN, apiBase: "https://api.test.com" });
    const result = await client.get("/zones");
    expect(result.success).toBe(true);
    expect(mock).toHaveBeenCalledTimes(2);
  });

  it("extracts error detail from Cloudflare error body", async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({
        success: false,
        errors: [{ code: 7003, message: "No route for that URI" }],
        messages: [],
        result: null,
      }), { status: 404, statusText: "Not Found" }),
    );
    const client = new CloudflareClient({ apiToken: VALID_TOKEN, apiBase: "https://api.test.com" });
    await expect(client.get("/nonexistent")).rejects.toThrow("No route for that URI");
  });

  it("falls back to statusText when error body is not JSON", { timeout: 20_000 }, async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(
      new Response("not json", { status: 500, statusText: "Internal Server Error" }),
    );
    const client = new CloudflareClient({ apiToken: VALID_TOKEN, apiBase: "https://api.test.com" });
    await expect(client.get("/broken")).rejects.toThrow("Internal Server Error");
  });
});

// === Circuit breaker integration ===

describe("Circuit breaker integration", () => {
  // withRetry does 3 retries with exponential backoff (1s+2s+4s = 7s per call).
  // Need 2 calls to hit threshold (5 failures from 4+4 retries) = ~14s total.
  it("opens circuit after threshold failures", { timeout: 20_000 }, async () => {
    globalThis.fetch = mockFetchError(500, "Server Error");
    const client = new CloudflareClient({ apiToken: VALID_TOKEN, apiBase: "https://api.test.com" });

    // Each call retries 3x internally (withRetry default), so 4 calls total per get()
    // Circuit breaker threshold is 5 failures.
    // After 2 get() calls = 8 fetch calls = 8 failures → circuit opens
    await expect(client.get("/fail")).rejects.toThrow();
    await expect(client.get("/fail")).rejects.toThrow();

    // Next call should fail immediately with circuit breaker error (no fetch)
    const fetchBefore = (globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls.length;
    await expect(client.get("/fail")).rejects.toThrow("Circuit breaker open");
    const fetchAfter = (globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls.length;
    expect(fetchAfter).toBe(fetchBefore); // no new fetch calls
  });
});
