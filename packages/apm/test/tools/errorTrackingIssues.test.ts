import { describe, it, expect, vi } from "vitest";
import { errorTrackingIssuesHandler } from "../../src/tools/errorTrackingIssues.js";
import { createMockContext } from "./testHelpers.js";

describe("error_tracking_issues", () => {
  it("returns CSV with grouped error issues", async () => {
    const ctx = createMockContext();
    (ctx.provider.searchSpansAdvanced as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        { attributes: { service: "web", timestamp: "2024-01-01T00:00:00Z", meta: { "error.type": "TimeoutError", "error.message": "Connection timed out" } } },
        { attributes: { service: "web", timestamp: "2024-01-01T00:05:00Z", meta: { "error.type": "TimeoutError", "error.message": "Connection timed out" } } },
        { attributes: { service: "api", timestamp: "2024-01-01T00:10:00Z", meta: { "error.type": "ValidationError", "error.message": "Invalid input" } } },
      ],
    });

    const result = await errorTrackingIssuesHandler(
      { service: "web", timeframe: "1h", environment: "production" },
      ctx,
    );

    expect(result.content).toContain("error_type,message,count,first_seen,last_seen,services_affected");
    expect(result.content).toContain("TimeoutError");
    expect(result.content).toContain("ValidationError");
    expect(result.hints).toContain("2 unique error types");
  });

  it("throws noDataError when no error spans", async () => {
    const ctx = createMockContext();
    (ctx.provider.searchSpansAdvanced as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });

    await expect(
      errorTrackingIssuesHandler({ service: "web", timeframe: "1h", environment: "production" }, ctx),
    ).rejects.toThrow("No data found");
  });

  it("reports most frequent error in hints", async () => {
    const ctx = createMockContext();
    (ctx.provider.searchSpansAdvanced as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        { attributes: { service: "web", timestamp: "2024-01-01T00:00:00Z", meta: { "error.type": "DBError", "error.message": "deadlock" } } },
        { attributes: { service: "web", timestamp: "2024-01-01T00:01:00Z", meta: { "error.type": "DBError", "error.message": "deadlock" } } },
        { attributes: { service: "web", timestamp: "2024-01-01T00:02:00Z", meta: { "error.type": "DBError", "error.message": "deadlock" } } },
      ],
    });

    const result = await errorTrackingIssuesHandler(
      { service: "web", timeframe: "1h", environment: "production" },
      ctx,
    );

    expect(result.hints.some((h) => h.includes("Most frequent") && h.includes("DBError") && h.includes("3"))).toBe(true);
  });

  it("adds hint when status param is provided", async () => {
    const ctx = createMockContext();
    (ctx.provider.searchSpansAdvanced as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        { attributes: { service: "web", timestamp: "2024-01-01T00:00:00Z", meta: { "error.type": "Error", "error.message": "fail" } } },
      ],
    });

    const result = await errorTrackingIssuesHandler(
      { service: "web", timeframe: "1h", environment: "production", status: "open" },
      ctx,
    );

    expect(result.hints.some((h) => h.includes("status filter") && h.includes("open"))).toBe(true);
  });
});
