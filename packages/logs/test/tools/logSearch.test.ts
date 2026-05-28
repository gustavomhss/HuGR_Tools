import { describe, it, expect, vi } from "vitest";
import { logSearchHandler } from "../../src/tools/logSearch.js";
import { createMockContext } from "./testHelpers.js";

describe("log_search", () => {
  it("returns CSV with matching logs", async () => {
    const ctx = createMockContext();
    (ctx.provider.searchLogsAdvanced as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        { attributes: { timestamp: "2024-01-01T12:00:00Z", service: "api-gateway", tags: ["source:nginx"], status: "info", message: "Request processed" } },
        { attributes: { timestamp: "2024-01-01T12:01:00Z", service: "api-gateway", tags: ["source:nginx"], status: "error", message: "Connection timeout" } },
      ],
    });

    const result = await logSearchHandler(
      { query: "timeout", service: "api-gateway", environment: "production", timeframe: "1h", limit: 10, detail: "concise" },
      ctx,
    );

    expect(result.content).toContain("timestamp,service,source,status,message");
    expect(result.content).toContain("api-gateway");
    expect(result.content).toContain("Request processed");
    expect(result.hints).toContain("Found 2 logs matching query");
  });

  it("throws noDataError when no logs found", async () => {
    const ctx = createMockContext();
    (ctx.provider.searchLogsAdvanced as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });

    await expect(
      logSearchHandler(
        { query: "test", environment: "production", timeframe: "1h", limit: 10, detail: "concise" },
        ctx,
      ),
    ).rejects.toThrow("No data found");
  });

  it("builds correct query with all filters", async () => {
    const ctx = createMockContext();
    (ctx.provider.searchLogsAdvanced as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        { attributes: { timestamp: "2024-01-01T12:00:00Z", service: "svc", status: "error", message: "test" } },
      ],
    });

    await logSearchHandler(
      { query: "my query", service: "web-app", source: "java", status: "error", environment: "staging", timeframe: "1h", limit: 5, detail: "concise" },
      ctx,
    );

    const mockFn = ctx.provider.searchLogsAdvanced as ReturnType<typeof vi.fn>;
    const call = mockFn.mock.calls[0]![0];

    expect(call.filter.query).toContain("my query");
    expect(call.filter.query).toContain("env:staging");
    expect(call.filter.query).toContain("service:web-app");
    expect(call.filter.query).toContain("source:java");
    expect(call.filter.query).toContain("status:error");
    expect(call.page.limit).toBe(5);
  });

  it("truncates rows at maxResults boundary in concise mode", async () => {
    const ctx = createMockContext();
    // Create 15 logs — more than concise limit of 10
    (ctx.provider.searchLogsAdvanced as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: Array.from({ length: 15 }, (_, i) => ({
        attributes: {
          timestamp: `2024-01-01T12:${String(i).padStart(2, "0")}:00Z`,
          service: "api",
          tags: ["source:python"],
          status: "info",
          message: `Log entry ${i}`,
        },
      })),
    });

    const result = await logSearchHandler(
      { query: "test", environment: "production", timeframe: "1h", limit: 50, detail: "concise" },
      ctx,
    );

    // Concise mode maxResults=10, so only first 10 should appear
    expect(result.content).toContain("Log entry 0");
    expect(result.content).toContain("Log entry 9");
    expect(result.content).not.toContain("Log entry 10");
    expect(result.content).not.toContain("Log entry 14");
  });

  it("escapes special characters in service name via escapeQueryValue", async () => {
    const ctx = createMockContext();
    (ctx.provider.searchLogsAdvanced as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        { attributes: { timestamp: "2024-01-01T12:00:00Z", service: "my service (v2)", tags: [], status: "info", message: "ok" } },
      ],
    });

    await logSearchHandler(
      { query: "*", service: "my service (v2)", environment: "production", timeframe: "1h", limit: 10, detail: "concise" },
      ctx,
    );

    const mockFn = ctx.provider.searchLogsAdvanced as ReturnType<typeof vi.fn>;
    const call = mockFn.mock.calls[0]![0];

    // escapeQueryValue wraps values with special chars (spaces, parens) in double quotes
    expect(call.filter.query).toContain('service:"my service (v2)"');
  });

  it("respects detailed mode for max results", async () => {
    const ctx = createMockContext();
    (ctx.provider.searchLogsAdvanced as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: Array.from({ length: 60 }, (_, i) => ({
        attributes: {
          timestamp: `2024-01-01T12:${String(i).padStart(2, "0")}:00Z`,
          service: "api",
          tags: ["source:python"],
          status: "info",
          message: `Log ${i}`,
        },
      })),
    });

    const result = await logSearchHandler(
      { query: "test", environment: "production", timeframe: "1h", limit: 100, detail: "detailed" },
      ctx,
    );

    // detailed mode should show more rows than concise
    expect(result.content).toContain("Log 49");
  });
});
