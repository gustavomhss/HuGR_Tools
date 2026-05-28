import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { DatadogClient } from "../../src/datadog/client.js";

// Valid keys for testing
const VALID_API_KEY = "a".repeat(32);
const VALID_APP_KEY = "b".repeat(40);

function mockFetchOk(body: unknown = { data: "ok" }) {
  return vi.fn().mockResolvedValue({
    ok: true,
    status: 200,
    statusText: "OK",
    json: () => Promise.resolve(body),
  });
}

function mockFetchError(status: number, statusText = "Error") {
  return vi.fn().mockResolvedValue({
    ok: false,
    status,
    statusText,
    json: () => Promise.resolve({ errors: ["fail"] }),
  });
}

describe("DatadogClient", () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.useFakeTimers();
    fetchMock = mockFetchOk();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  // ──────────────────────────────────────────────
  // Constructor — key format validation
  // ──────────────────────────────────────────────

  describe("constructor key validation", () => {
    it("accepts valid 32-hex API key and 40-hex APP key", () => {
      expect(() => new DatadogClient({ apiKey: VALID_API_KEY, appKey: VALID_APP_KEY })).not.toThrow();
    });

    it("throws on API key shorter than 32 chars", () => {
      expect(() => new DatadogClient({ apiKey: "a".repeat(31), appKey: VALID_APP_KEY }))
        .toThrow("Invalid DD-API-KEY format");
    });

    it("throws on API key longer than 32 chars", () => {
      expect(() => new DatadogClient({ apiKey: "a".repeat(33), appKey: VALID_APP_KEY }))
        .toThrow("Invalid DD-API-KEY format");
    });

    it("throws on API key with non-hex characters", () => {
      expect(() => new DatadogClient({ apiKey: "g".repeat(32), appKey: VALID_APP_KEY }))
        .toThrow("Invalid DD-API-KEY format");
    });

    it("throws on APP key shorter than 40 chars", () => {
      expect(() => new DatadogClient({ apiKey: VALID_API_KEY, appKey: "b".repeat(39) }))
        .toThrow("Invalid DD-APP-KEY format");
    });

    it("throws on APP key longer than 40 chars", () => {
      expect(() => new DatadogClient({ apiKey: VALID_API_KEY, appKey: "b".repeat(41) }))
        .toThrow("Invalid DD-APP-KEY format");
    });

    it("throws on APP key with non-hex characters", () => {
      expect(() => new DatadogClient({ apiKey: VALID_API_KEY, appKey: "z".repeat(40) }))
        .toThrow("Invalid DD-APP-KEY format");
    });

    it("throws on empty API key", () => {
      expect(() => new DatadogClient({ apiKey: "", appKey: VALID_APP_KEY }))
        .toThrow("Invalid DD-API-KEY format");
    });

    it("throws on empty APP key", () => {
      expect(() => new DatadogClient({ apiKey: VALID_API_KEY, appKey: "" }))
        .toThrow("Invalid DD-APP-KEY format");
    });

    it("accepts uppercase hex characters in keys", () => {
      expect(() => new DatadogClient({ apiKey: "A".repeat(32), appKey: "B".repeat(40) })).not.toThrow();
    });
  });

  // ──────────────────────────────────────────────
  // INV-S001: Read-only — no mutation methods
  // AD-01: POST allowed for search/aggregate
  // ──────────────────────────────────────────────

  describe("INV-S001: read-only enforcement", () => {
    it("Phase 1 API calls all use GET method", async () => {
      const client = new DatadogClient({ apiKey: VALID_API_KEY, appKey: VALID_APP_KEY });
      const now = Date.now();
      const oneHourAgo = now - 3_600_000;

      // Call every Phase 1 public method (all GET)
      await client.queryMetrics("avg:system.cpu.user{*}", oneHourAgo, now);
      await client.searchEvents("source:deploy", oneHourAgo, now);
      await client.getMonitors();
      await client.getSLOs();
      await client.querySpans("service:web", oneHourAgo, now);
      await client.searchLogs("status:error", oneHourAgo, now);
      await client.getServiceCatalog();
      await client.getIncidents();
      await client.getDORAMetrics("web-service", oneHourAgo, now);
      await client.getUsageMetering(oneHourAgo, now);

      expect(fetchMock).toHaveBeenCalledTimes(10);

      for (let i = 0; i < 10; i++) {
        const callArgs = fetchMock.mock.calls[i]!;
        const options = callArgs[1] as RequestInit;
        expect(options.method).toBe("GET");
      }
    });

    it("Phase 2 search/aggregate methods use POST (read-only per AD-01)", async () => {
      const client = new DatadogClient({ apiKey: VALID_API_KEY, appKey: VALID_APP_KEY });

      await client.searchSpansAdvanced({ filter: { query: "service:web" } });
      await client.aggregateSpans({ filter: { query: "service:web" }, compute: [{ aggregation: "count" }] });
      await client.searchLogsAdvanced({ filter: { query: "status:error" } });
      await client.aggregateLogs({ filter: { query: "service:web" }, compute: [{ aggregation: "count" }] });

      expect(fetchMock).toHaveBeenCalledTimes(4);
      for (let i = 0; i < 4; i++) {
        const options = fetchMock.mock.calls[i]![1] as RequestInit;
        expect(options.method).toBe("POST");
        expect(options.body).toBeDefined();
      }
    });

    it("DatadogClient has no mutation method names (create, update, delete, etc.)", () => {
      const client = new DatadogClient({ apiKey: VALID_API_KEY, appKey: VALID_APP_KEY });
      const proto = Object.getPrototypeOf(client) as Record<string, unknown>;
      const methodNames = Object.getOwnPropertyNames(proto).filter(
        (name) => typeof proto[name] === "function" && name !== "constructor",
      );

      const writeMethodPatterns = [/^create/i, /^update/i, /^delete/i, /^remove/i, /^put/i, /^patch/i, /^mutate/i];
      for (const method of methodNames) {
        for (const pattern of writeMethodPatterns) {
          expect(method).not.toMatch(pattern);
        }
      }
    });
  });

  // ──────────────────────────────────────────────
  // All 10 GET methods — correct URL, headers, params
  // ──────────────────────────────────────────────

  describe("10 GET methods exist and make correct HTTP calls", () => {
    let client: DatadogClient;
    const now = 1_700_000_000_000; // fixed timestamp
    const oneHourAgo = now - 3_600_000;

    beforeEach(() => {
      vi.setSystemTime(now);
      client = new DatadogClient({ apiKey: VALID_API_KEY, appKey: VALID_APP_KEY });
    });

    function assertHeaders(callIndex = 0) {
      const options = fetchMock.mock.calls[callIndex]![1] as RequestInit;
      const headers = options.headers as Record<string, string>;
      expect(headers["DD-API-KEY"]).toBe(VALID_API_KEY);
      expect(headers["DD-APPLICATION-KEY"]).toBe(VALID_APP_KEY);
      expect(headers["Content-Type"]).toBe("application/json");
    }

    function getCalledUrl(callIndex = 0): URL {
      return new URL(fetchMock.mock.calls[callIndex]![0] as string);
    }

    it("queryMetrics(query, from, to) — calls /v1/query with correct params", async () => {
      await client.queryMetrics("avg:system.cpu.user{*}", oneHourAgo, now);

      const url = getCalledUrl();
      expect(url.pathname).toBe("/api/v1/query");
      expect(url.searchParams.get("query")).toBe("avg:system.cpu.user{*}");
      // from/to are divided by 1000 (epoch seconds)
      expect(url.searchParams.get("from")).toBe(String(Math.floor(oneHourAgo / 1000)));
      expect(url.searchParams.get("to")).toBe(String(Math.floor(now / 1000)));
      assertHeaders();
    });

    it("searchEvents(filter, from, to) — calls /v1/events", async () => {
      await client.searchEvents("source:deploy", oneHourAgo, now);

      const url = getCalledUrl();
      expect(url.pathname).toBe("/api/v1/events");
      expect(url.searchParams.get("start")).toBe(String(Math.floor(oneHourAgo / 1000)));
      expect(url.searchParams.get("end")).toBe(String(Math.floor(now / 1000)));
      expect(url.searchParams.get("tags")).toBe("source:deploy");
      assertHeaders();
    });

    it("getMonitors() — calls /v1/monitor without params", async () => {
      await client.getMonitors();

      const url = getCalledUrl();
      expect(url.pathname).toBe("/api/v1/monitor");
      expect(url.search).toBe("");
      assertHeaders();
    });

    it("getMonitors(tags) — calls /v1/monitor with monitor_tags param", async () => {
      await client.getMonitors("env:prod");

      const url = getCalledUrl();
      expect(url.pathname).toBe("/api/v1/monitor");
      expect(url.searchParams.get("monitor_tags")).toBe("env:prod");
      assertHeaders();
    });

    it("getSLOs() — calls /v1/slo without params", async () => {
      await client.getSLOs();

      const url = getCalledUrl();
      expect(url.pathname).toBe("/api/v1/slo");
      expect(url.search).toBe("");
      assertHeaders();
    });

    it("getSLOs(ids) — calls /v1/slo with ids param", async () => {
      await client.getSLOs("id1,id2");

      const url = getCalledUrl();
      expect(url.pathname).toBe("/api/v1/slo");
      expect(url.searchParams.get("ids")).toBe("id1,id2");
      assertHeaders();
    });

    it("querySpans(filter, from, to) — calls /v2/spans/events/search", async () => {
      await client.querySpans("service:web", oneHourAgo, now);

      const url = getCalledUrl();
      expect(url.pathname).toBe("/api/v2/spans/events/search");
      expect(url.searchParams.get("filter[query]")).toBe("service:web");
      expect(url.searchParams.get("filter[from]")).toBe(new Date(oneHourAgo).toISOString());
      expect(url.searchParams.get("filter[to]")).toBe(new Date(now).toISOString());
      expect(url.searchParams.get("page[limit]")).toBe("50");
      assertHeaders();
    });

    it("searchLogs(filter, from, to) — calls /v2/logs/events/search", async () => {
      await client.searchLogs("status:error", oneHourAgo, now);

      const url = getCalledUrl();
      expect(url.pathname).toBe("/api/v2/logs/events/search");
      expect(url.searchParams.get("filter[query]")).toBe("status:error");
      expect(url.searchParams.get("filter[from]")).toBe(new Date(oneHourAgo).toISOString());
      expect(url.searchParams.get("filter[to]")).toBe(new Date(now).toISOString());
      expect(url.searchParams.get("page[limit]")).toBe("50");
      assertHeaders();
    });

    it("getServiceCatalog() — calls /v2/services/definitions", async () => {
      await client.getServiceCatalog();

      const url = getCalledUrl();
      expect(url.pathname).toBe("/api/v2/services/definitions");
      expect(url.search).toBe("");
      assertHeaders();
    });

    it("getIncidents() — calls /v2/incidents without params", async () => {
      await client.getIncidents();

      const url = getCalledUrl();
      expect(url.pathname).toBe("/api/v2/incidents");
      expect(url.search).toBe("");
      assertHeaders();
    });

    it("getIncidents(filter) — calls /v2/incidents with filter param", async () => {
      await client.getIncidents("state:active");

      const url = getCalledUrl();
      expect(url.pathname).toBe("/api/v2/incidents");
      expect(url.searchParams.get("filter")).toBe("state:active");
      assertHeaders();
    });

    it("getDORAMetrics(service, from, to) — calls /v2/dora/deployment_frequency", async () => {
      await client.getDORAMetrics("web-service", oneHourAgo, now);

      const url = getCalledUrl();
      expect(url.pathname).toBe("/api/v2/dora/deployment_frequency");
      expect(url.searchParams.get("filter[service]")).toBe("web-service");
      expect(url.searchParams.get("filter[from]")).toBe(new Date(oneHourAgo).toISOString());
      expect(url.searchParams.get("filter[to]")).toBe(new Date(now).toISOString());
      assertHeaders();
    });

    it("getUsageMetering(from, to) — calls /v2/usage/hourly_usage", async () => {
      await client.getUsageMetering(oneHourAgo, now);

      const url = getCalledUrl();
      expect(url.pathname).toBe("/api/v2/usage/hourly_usage");
      expect(url.searchParams.get("filter[timestamp][start]")).toBe(new Date(oneHourAgo).toISOString());
      expect(url.searchParams.get("filter[timestamp][end]")).toBe(new Date(now).toISOString());
      expect(url.searchParams.get("filter[product_families]")).toBe("all");
      assertHeaders();
    });
  });

  // ──────────────────────────────────────────────
  // Non-ok responses trigger circuit breaker
  // ──────────────────────────────────────────────

  describe("non-ok responses trigger circuit breaker", () => {
    it("records failure on non-ok response and eventually opens circuit", async () => {
      // Use a 400 error (non-retryable) so withRetry does not retry
      fetchMock = mockFetchError(400, "Bad Request");
      vi.stubGlobal("fetch", fetchMock);

      const client = new DatadogClient({ apiKey: VALID_API_KEY, appKey: VALID_APP_KEY });

      // CIRCUIT_BREAKER_THRESHOLD = 5, so 5 failures should open the circuit
      for (let i = 0; i < 5; i++) {
        await expect(client.queryMetrics("q", 0, 1000)).rejects.toThrow("Datadog API 400");
      }

      // 6th call should be blocked by circuit breaker
      await expect(client.queryMetrics("q", 0, 1000)).rejects.toThrow("Circuit breaker open");
    });
  });

  // ──────────────────────────────────────────────
  // POST method resilience (F-02)
  // ──────────────────────────────────────────────

  describe("post() resilience — identical to get()", () => {
    it("circuit breaker opens after 5 POST failures", async () => {
      fetchMock = mockFetchError(400, "Bad Request");
      vi.stubGlobal("fetch", fetchMock);

      const client = new DatadogClient({ apiKey: VALID_API_KEY, appKey: VALID_APP_KEY });

      for (let i = 0; i < 5; i++) {
        await expect(
          client.searchSpansAdvanced({ filter: { query: "service:web" } }),
        ).rejects.toThrow("Datadog API 400");
      }

      await expect(
        client.searchSpansAdvanced({ filter: { query: "service:web" } }),
      ).rejects.toThrow("Circuit breaker open");
    });

    it("POST sends JSON.stringify body", async () => {
      const client = new DatadogClient({ apiKey: VALID_API_KEY, appKey: VALID_APP_KEY });
      const body = { filter: { query: "service:web" }, compute: [{ aggregation: "count" }] };

      await client.aggregateSpans(body);

      expect(fetchMock).toHaveBeenCalledTimes(1);
      const options = fetchMock.mock.calls[0]![1] as RequestInit;
      expect(options.body).toBe(JSON.stringify(body));
      expect(options.method).toBe("POST");
    });

    it("POST includes correct auth headers", async () => {
      const client = new DatadogClient({ apiKey: VALID_API_KEY, appKey: VALID_APP_KEY });

      await client.searchLogsAdvanced({ filter: { query: "status:error" } });

      const options = fetchMock.mock.calls[0]![1] as RequestInit;
      const headers = options.headers as Record<string, string>;
      expect(headers["DD-API-KEY"]).toBe(VALID_API_KEY);
      expect(headers["DD-APPLICATION-KEY"]).toBe(VALID_APP_KEY);
      expect(headers["Content-Type"]).toBe("application/json");
    });
  });

  // ──────────────────────────────────────────────
  // Response parsing
  // ──────────────────────────────────────────────

  describe("response parsing", () => {
    it("returns parsed JSON body on success", async () => {
      const responseData = { series: [{ metric: "cpu", points: [[1, 0.5]] }] };
      fetchMock = mockFetchOk(responseData);
      vi.stubGlobal("fetch", fetchMock);

      const client = new DatadogClient({ apiKey: VALID_API_KEY, appKey: VALID_APP_KEY });
      const result = await client.queryMetrics("avg:system.cpu{*}", 0, 1000);
      expect(result).toEqual(responseData);
    });
  });
});
