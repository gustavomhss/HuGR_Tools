import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { BaseHttpClient } from "../../src/http/client.js";
import { HttpError } from "../../src/http/errors.js";

// Expose request for testing via subclass
class TestClient extends BaseHttpClient {
  testRequest<T>(method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE", path: string, opts?: Parameters<BaseHttpClient["request"]>[2]) {
    return this.request<T>(method, path, opts);
  }
}

function makeResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("BaseHttpClient", () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("calls fetch with correct URL and headers", async () => {
    fetchMock.mockResolvedValue(makeResponse({ value: 1 }));
    const client = new TestClient({ baseUrl: "https://api.example.com", headers: { "X-Token": "tok" } });
    const result = await client.testRequest<{ value: number }>("GET", "/resource");
    expect(result).toEqual({ value: 1 });
    expect(fetchMock).toHaveBeenCalledOnce();
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://api.example.com/resource");
    expect((init.headers as Record<string, string>)["X-Token"]).toBe("tok");
  });

  it("appends query params to URL", async () => {
    fetchMock.mockResolvedValue(makeResponse({}));
    const client = new TestClient({ baseUrl: "https://api.example.com" });
    await client.testRequest("GET", "/items", { query: { page: "2", size: "10" } });
    const [url] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toContain("page=2");
    expect(url).toContain("size=10");
  });

  it("skips undefined query params", async () => {
    fetchMock.mockResolvedValue(makeResponse({}));
    const client = new TestClient({ baseUrl: "https://api.example.com" });
    await client.testRequest("GET", "/items", { query: { page: "1", filter: undefined } });
    const [url] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).not.toContain("filter");
  });

  it("throws HttpError on 4xx response", async () => {
    fetchMock.mockResolvedValue(makeResponse({ error: "not found" }, 404));
    const client = new TestClient({ baseUrl: "https://api.example.com", retry: { maxRetries: 0 } });
    await expect(client.testRequest("GET", "/missing")).rejects.toThrow(HttpError);
  });

  it("HttpError has status and method fields", async () => {
    fetchMock.mockResolvedValue(makeResponse({ error: "bad request" }, 400));
    const client = new TestClient({ baseUrl: "https://api.example.com", retry: { maxRetries: 0 } });
    try {
      await client.testRequest("POST", "/items");
    } catch (err) {
      expect(err).toBeInstanceOf(HttpError);
      expect((err as HttpError).status).toBe(400);
      expect((err as HttpError).method).toBe("POST");
    }
  });

  it("merges per-call headers over static headers", async () => {
    fetchMock.mockResolvedValue(makeResponse({}));
    const client = new TestClient({ baseUrl: "https://api.example.com", headers: { "X-A": "1" } });
    await client.testRequest("GET", "/r", { headers: { "X-B": "2" } });
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    const headers = init.headers as Record<string, string>;
    expect(headers["X-A"]).toBe("1");
    expect(headers["X-B"]).toBe("2");
  });

  it("serializes body for POST", async () => {
    fetchMock.mockResolvedValue(makeResponse({}));
    const client = new TestClient({ baseUrl: "https://api.example.com" });
    await client.testRequest("POST", "/items", { body: { key: "val" } });
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(init.body).toBe(JSON.stringify({ key: "val" }));
  });

  it("does not send body for GET", async () => {
    fetchMock.mockResolvedValue(makeResponse({}));
    const client = new TestClient({ baseUrl: "https://api.example.com" });
    await client.testRequest("GET", "/items", { body: { key: "val" } });
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(init.body).toBeUndefined();
  });
});
