import { describe, it, expect, vi } from "vitest";
import { errorAnalysisHandler } from "../../src/tools/errorAnalysis.js";
import { createMockContext } from "./testHelpers.js";

describe("errorAnalysisHandler", () => {
  it("returns grouped error data with CSV headers", async () => {
    const now = Date.now();
    const ctx = createMockContext();
    (ctx.provider.searchLogs as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        { attributes: { timestamp: new Date(now - 10_000).toISOString(), message: "NullPointerException in CheckoutService", status: "error" } },
        { attributes: { timestamp: new Date(now - 20_000).toISOString(), message: "NullPointerException in CheckoutService", status: "error" } },
        { attributes: { timestamp: new Date(now - 30_000).toISOString(), message: "TimeoutException in PaymentGateway", status: "error" } },
      ],
    });

    const result = await errorAnalysisHandler(
      { service: "checkout", timeframe: "1h" },
      ctx,
    );

    expect(result.content).toContain("# error_analysis response");
    expect(result.content).toContain("error_group,status,count,first_seen,trend,correlated_deploy");
    expect(result.hints).toBeInstanceOf(Array);
    expect(result.hints).toEqual(
      expect.arrayContaining([
        expect.stringContaining("error group"),
      ]),
    );
  });

  it("throws noDataError when no error logs found", async () => {
    const ctx = createMockContext();
    (ctx.provider.searchLogs as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });
    (ctx.provider.searchEvents as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });

    await expect(
      errorAnalysisHandler({ service: "ghost-svc", timeframe: "1h" }, ctx),
    ).rejects.toThrow("No data found");
  });

  it("classifies errors as NEW vs EXISTING based on midpoint", async () => {
    const now = Date.now();
    const ctx = createMockContext();
    (ctx.provider.searchLogs as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        // Old error (first half of 1h window)
        { attributes: { timestamp: new Date(now - 50 * 60_000).toISOString(), message: "OldError: connection refused", status: "error" } },
        // New error (second half)
        { attributes: { timestamp: new Date(now - 5 * 60_000).toISOString(), message: "NewError: disk full", status: "error" } },
      ],
    });

    const result = await errorAnalysisHandler(
      { service: "api", timeframe: "1h" },
      ctx,
    );

    expect(result.content).toContain("NEW");
    expect(result.content).toContain("EXISTING");
  });

  it("correlates errors with deploy events within 5min window", async () => {
    const now = Date.now();
    const errorTs = now - 10 * 60_000;
    const deployTs = errorTs - 2 * 60_000; // Deploy 2 min before error
    const ctx = createMockContext();

    (ctx.provider.searchLogs as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        { attributes: { timestamp: new Date(errorTs).toISOString(), message: "Error after deploy", status: "error" } },
      ],
    });
    (ctx.provider.searchEvents as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        { attributes: { timestamp: new Date(deployTs).toISOString(), message: "Deploy v3.0", evt: { name: "deploy" } } },
      ],
    });

    const result = await errorAnalysisHandler(
      { service: "checkout", timeframe: "1h" },
      ctx,
    );

    expect(result.hints).toEqual(
      expect.arrayContaining([
        expect.stringContaining("correlated with a deploy"),
      ]),
    );
  });

  it("shows trending indicator for error groups", async () => {
    const now = Date.now();
    const ctx = createMockContext();
    // Many recent errors = trending up
    const recentErrors = Array.from({ length: 8 }, (_, i) => ({
      attributes: { timestamp: new Date(now - i * 60_000).toISOString(), message: "TrendingError: rate exceeded", status: "error" },
    }));
    // A few old errors
    const oldErrors = Array.from({ length: 2 }, (_, i) => ({
      attributes: { timestamp: new Date(now - (50 + i) * 60_000).toISOString(), message: "TrendingError: rate exceeded", status: "error" },
    }));
    (ctx.provider.searchLogs as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [...recentErrors, ...oldErrors],
    });

    const result = await errorAnalysisHandler(
      { service: "api", timeframe: "1h" },
      ctx,
    );

    expect(result.content).toContain("error_analysis");
    expect(result.hints.some((h) => h.includes("error group"))).toBe(true);
  });

  it("handles detailed mode with more results", async () => {
    const now = Date.now();
    const ctx = createMockContext();
    const errors = Array.from({ length: 20 }, (_, i) => ({
      attributes: { timestamp: new Date(now - i * 60_000).toISOString(), message: `Error type ${i % 5}: different errors`, status: "error" },
    }));
    (ctx.provider.searchLogs as ReturnType<typeof vi.fn>).mockResolvedValue({ data: errors });

    const result = await errorAnalysisHandler(
      { service: "api", timeframe: "1h", detail: "detailed" },
      ctx,
    );

    expect(result.content).toContain("detailed");
  });

  it("handles degraded APIs gracefully", async () => {
    const now = Date.now();
    const ctx = createMockContext();
    (ctx.provider.searchLogs as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [{ attributes: { timestamp: new Date(now).toISOString(), message: "Error", status: "error" } }],
    });
    (ctx.provider.searchEvents as ReturnType<typeof vi.fn>).mockRejectedValue(new Error("Events down"));
    (ctx.provider.queryMetrics as ReturnType<typeof vi.fn>).mockRejectedValue(new Error("Metrics down"));

    const result = await errorAnalysisHandler(
      { service: "api", timeframe: "1h" },
      ctx,
    );

    expect(result.content).toContain("error_analysis");
  });

  it("includes severity filter in hints when severity is specified", async () => {
    const now = Date.now();
    const ctx = createMockContext();
    (ctx.provider.searchLogs as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        { attributes: { timestamp: new Date(now - 5_000).toISOString(), message: "Critical failure", status: "critical" } },
      ],
    });

    const result = await errorAnalysisHandler(
      { service: "api", timeframe: "1h", severity: "critical" },
      ctx,
    );

    expect(result.hints).toEqual(
      expect.arrayContaining([
        expect.stringContaining("severity: critical"),
      ]),
    );
  });

  // --- Line 186: severity "error" filter branch ---

  it("uses status:error filter when severity is 'error'", async () => {
    const now = Date.now();
    const ctx = createMockContext();
    (ctx.provider.searchLogs as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        { attributes: { timestamp: new Date(now - 5_000).toISOString(), message: "Some error occurred", status: "error" } },
      ],
    });

    const result = await errorAnalysisHandler(
      { service: "api", timeframe: "1h", severity: "error" },
      ctx,
    );

    // Verify the filter used for searchLogs includes "status:error"
    const searchLogsCall = (ctx.provider.searchLogs as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(searchLogsCall[0]).toContain("status:error");
    expect(result.content).toContain("error_analysis");
    expect(result.hints).toEqual(
      expect.arrayContaining([
        expect.stringContaining("severity: error"),
      ]),
    );
  });

  // --- Line 240: deploy event falls through to evt.name when message is missing ---

  it("uses evt.name for deploy description when message is missing", async () => {
    const now = Date.now();
    const errorTs = now - 10 * 60_000;
    const deployTs = errorTs + 2 * 60_000; // Deploy 2 min after error — within ±5min
    const ctx = createMockContext();

    (ctx.provider.searchLogs as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        { attributes: { timestamp: new Date(errorTs).toISOString(), message: "Error after deploy", status: "error" } },
      ],
    });
    // Deploy event with NO message, only evt.name
    (ctx.provider.searchEvents as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        { attributes: { timestamp: new Date(deployTs).toISOString(), evt: { name: "deploy-via-evt" } } },
      ],
    });

    const result = await errorAnalysisHandler(
      { service: "checkout", timeframe: "1h" },
      ctx,
    );

    expect(result.content).toContain("deploy-via-evt");
  });

  // --- Line 333: STABLE trend when firstHalf === secondHalf ---

  it("shows STABLE trend when error count is equal in both halves", async () => {
    const now = Date.now();
    const ctx = createMockContext();
    // 2 errors in first half, 2 errors in second half → STABLE
    const halfwayBack = 30 * 60_000; // 30 min for 1h timeframe
    (ctx.provider.searchLogs as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        { attributes: { timestamp: new Date(now - halfwayBack - 5 * 60_000).toISOString(), message: "StableError: same count", status: "error" } },
        { attributes: { timestamp: new Date(now - halfwayBack - 10 * 60_000).toISOString(), message: "StableError: same count", status: "error" } },
        { attributes: { timestamp: new Date(now - 5 * 60_000).toISOString(), message: "StableError: same count", status: "error" } },
        { attributes: { timestamp: new Date(now - 10 * 60_000).toISOString(), message: "StableError: same count", status: "error" } },
      ],
    });

    const result = await errorAnalysisHandler(
      { service: "api", timeframe: "1h" },
      ctx,
    );

    expect(result.content).toContain("STABLE");
  });

  // --- Line 367: truncatePattern truncation when text > maxLen ---

  it("truncates long error patterns exceeding 80 characters", async () => {
    const now = Date.now();
    const ctx = createMockContext();
    const longMessage = "A".repeat(100) + ": this is a very long error message pattern";

    (ctx.provider.searchLogs as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        { attributes: { timestamp: new Date(now - 5_000).toISOString(), message: longMessage, status: "error" } },
      ],
    });

    const result = await errorAnalysisHandler(
      { service: "api", timeframe: "1h" },
      ctx,
    );

    // The error_group column should contain "..." indicating truncation
    expect(result.content).toContain("...");
  });

  // --- Lines 204-209: log entry attribute fallbacks ---

  it("handles log entries with missing attributes", async () => {
    const now = Date.now();
    const ctx = createMockContext();
    (ctx.provider.searchLogs as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        { attributes: {} },
        {},
      ],
    });

    const result = await errorAnalysisHandler(
      { service: "api", timeframe: "1h" },
      ctx,
    );

    expect(result.content).toContain("unknown error");
  });

  // --- Lines 232-237: deploy event attribute fallbacks ---

  it("handles deploy events with no attributes", async () => {
    const now = Date.now();
    const errorTs = now - 2 * 60_000;
    const ctx = createMockContext();
    (ctx.provider.searchLogs as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        { attributes: { timestamp: new Date(errorTs).toISOString(), message: "Error during deploy", status: "error" } },
      ],
    });
    (ctx.provider.searchEvents as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        { attributes: {} },
        {},
      ],
    });

    const result = await errorAnalysisHandler(
      { service: "api", timeframe: "1h" },
      ctx,
    );

    expect(result.content).toContain("error_analysis");
  });

  // --- Line 75: deploys API rejected ---

  it("handles deploys API rejection gracefully", async () => {
    const now = Date.now();
    const ctx = createMockContext();
    (ctx.provider.searchLogs as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        { attributes: { timestamp: new Date(now - 5_000).toISOString(), message: "Error occurred", status: "error" } },
      ],
    });
    (ctx.provider.searchEvents as ReturnType<typeof vi.fn>).mockRejectedValue(new Error("Events API down"));

    const result = await errorAnalysisHandler(
      { service: "api", timeframe: "1h" },
      ctx,
    );

    expect(result.hints).toEqual(
      expect.arrayContaining([
        expect.stringContaining("Partial data: Events API unavailable"),
      ]),
    );
  });
});
