import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
// Import via the package barrel (src/index.ts) — it chains the side-effect
// import of methods.ts that registers all API methods on DatadogClient.prototype.
// Direct client.ts imports leave the prototype empty under vitest's transformer.
import { DatadogClient } from "../../src/index.js";

const VALID_API_KEY = "a".repeat(32);
const VALID_APP_KEY = "b".repeat(40);

function makeResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    statusText: status === 200 ? "OK" : status === 401 ? "Unauthorized" : status === 429 ? "Too Many Requests" : "Error",
    headers: { "Content-Type": "application/json" },
  });
}

describe("DatadogClient constructor", () => {
  it("rejects an invalid API key format", () => {
    expect(
      () => new DatadogClient({ apiKey: "not-hex", appKey: VALID_APP_KEY }),
    ).toThrow("Invalid DD-API-KEY format");
  });

  it("rejects an invalid App key format", () => {
    expect(
      () => new DatadogClient({ apiKey: VALID_API_KEY, appKey: "short" }),
    ).toThrow("Invalid DD-APP-KEY format");
  });

  it("accepts valid 32-hex API key and 40-hex App key", () => {
    expect(
      () => new DatadogClient({ apiKey: VALID_API_KEY, appKey: VALID_APP_KEY }),
    ).not.toThrow();
  });

  it("uses default US1 base URL when no site specified", () => {
    const fetchMock = vi.fn().mockResolvedValue(makeResponse({ data: [] }));
    vi.stubGlobal("fetch", fetchMock);
    const client = new DatadogClient({ apiKey: VALID_API_KEY, appKey: VALID_APP_KEY });
    client.getMonitors().catch(() => {});
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining("https://api.datadoghq.com/api"),
      expect.any(Object),
    );
    vi.unstubAllGlobals();
  });

  it("builds EU base URL from site parameter", () => {
    const fetchMock = vi.fn().mockResolvedValue(makeResponse({ data: [] }));
    vi.stubGlobal("fetch", fetchMock);
    const client = new DatadogClient({
      apiKey: VALID_API_KEY,
      appKey: VALID_APP_KEY,
      site: "datadoghq.eu",
    });
    client.getMonitors().catch(() => {});
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining("https://api.datadoghq.eu/api"),
      expect.any(Object),
    );
    vi.unstubAllGlobals();
  });

  it("builds US5 base URL from site parameter", () => {
    const fetchMock = vi.fn().mockResolvedValue(makeResponse({ data: [] }));
    vi.stubGlobal("fetch", fetchMock);
    const client = new DatadogClient({
      apiKey: VALID_API_KEY,
      appKey: VALID_APP_KEY,
      site: "us5.datadoghq.com",
    });
    client.getMonitors().catch(() => {});
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining("https://api.us5.datadoghq.com/api"),
      expect.any(Object),
    );
    vi.unstubAllGlobals();
  });
});

describe("DatadogClient authorization headers", () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi.fn().mockResolvedValue(makeResponse({ monitors: [] }));
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("sends DD-API-KEY header", async () => {
    const client = new DatadogClient({ apiKey: VALID_API_KEY, appKey: VALID_APP_KEY });
    await client.getMonitors();
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect((init.headers as Record<string, string>)["DD-API-KEY"]).toBe(VALID_API_KEY);
  });

  it("sends DD-APPLICATION-KEY header", async () => {
    const client = new DatadogClient({ apiKey: VALID_API_KEY, appKey: VALID_APP_KEY });
    await client.getMonitors();
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect((init.headers as Record<string, string>)["DD-APPLICATION-KEY"]).toBe(VALID_APP_KEY);
  });

  it("sends Content-Type: application/json header", async () => {
    const client = new DatadogClient({ apiKey: VALID_API_KEY, appKey: VALID_APP_KEY });
    await client.getMonitors();
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect((init.headers as Record<string, string>)["Content-Type"]).toBe("application/json");
  });
});

describe("DatadogClient.getMonitors", () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("calls GET /v1/monitor", async () => {
    fetchMock.mockResolvedValue(makeResponse([]));
    const client = new DatadogClient({ apiKey: VALID_API_KEY, appKey: VALID_APP_KEY });
    await client.getMonitors();
    const [url] = fetchMock.mock.calls[0] as [string];
    expect(url).toContain("/v1/monitor");
  });

  it("appends monitor_tags param when provided", async () => {
    fetchMock.mockResolvedValue(makeResponse([]));
    const client = new DatadogClient({ apiKey: VALID_API_KEY, appKey: VALID_APP_KEY });
    await client.getMonitors("env:prod");
    const [url] = fetchMock.mock.calls[0] as [string];
    expect(url).toContain("monitor_tags=env%3Aprod");
  });

  it("surfaces 401 as auth_failed error message", async () => {
    fetchMock.mockResolvedValue(makeResponse({ errors: ["Invalid token"] }, 401));
    const client = new DatadogClient({ apiKey: VALID_API_KEY, appKey: VALID_APP_KEY });
    await expect(client.getMonitors()).rejects.toThrow("401");
  });
});

describe("DatadogClient.queryMetrics", () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("calls GET /v1/query with from/to in seconds", async () => {
    fetchMock.mockResolvedValue(makeResponse({ series: [] }));
    const client = new DatadogClient({ apiKey: VALID_API_KEY, appKey: VALID_APP_KEY });
    const fromMs = 1748476800000; // 2025-05-29T00:00:00Z in ms
    const toMs = fromMs + 3600 * 1000;
    await client.queryMetrics("avg:system.cpu.user{*}", fromMs, toMs);
    const [url] = fetchMock.mock.calls[0] as [string];
    expect(url).toContain("/v1/query");
    expect(url).toContain(`from=${Math.floor(fromMs / 1000)}`);
    expect(url).toContain(`to=${Math.floor(toMs / 1000)}`);
  });
});

describe("DatadogClient POST methods", () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("searchSpansAdvanced sends POST /v2/spans/events/search", async () => {
    fetchMock.mockResolvedValue(makeResponse({ data: [] }));
    const client = new DatadogClient({ apiKey: VALID_API_KEY, appKey: VALID_APP_KEY });
    const body = { filter: { query: "service:web" } };
    await client.searchSpansAdvanced(body);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toContain("/v2/spans/events/search");
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body as string)).toEqual(body);
  });

  it("surfaces 403 response as an error (non-retryable, returns immediately)", async () => {
    // Use 403 which is non-retryable so no retry backoff delays occur
    fetchMock.mockResolvedValue(makeResponse({ errors: ["forbidden"] }, 403));
    const client = new DatadogClient({ apiKey: VALID_API_KEY, appKey: VALID_APP_KEY });
    await expect(client.searchSpansAdvanced({})).rejects.toThrow("403");
  });

  it("retries 429 through the client via injected zero-delay (BUG-2 fix)", async () => {
    fetchMock
      .mockResolvedValueOnce(makeResponse({ errors: ["rate_limited"] }, 429))
      .mockResolvedValueOnce(makeResponse({ data: "ok" }, 200));
    const client = new DatadogClient({
      apiKey: VALID_API_KEY,
      appKey: VALID_APP_KEY,
      retry: { maxRetries: 2, baseDelayMs: 0, maxDelayMs: 0, delay: async () => {} },
    });
    const result = await client.searchSpansAdvanced({});
    expect(result).toEqual({ data: "ok" });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
