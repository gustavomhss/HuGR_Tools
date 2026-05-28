import { describe, it, expect, vi } from "vitest";
import { traceErrorsHandler } from "../../src/tools/traceErrors.js";
import { createMockContext } from "./testHelpers.js";

describe("trace_errors", () => {
  it("returns CSV with error traces", async () => {
    const ctx = createMockContext();
    (ctx.provider.searchSpansAdvanced as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        {
          attributes: {
            trace_id: "err-1",
            resource_name: "GET /api/users",
            duration: 200_000_000,
            timestamp: "2024-01-01T00:00:00Z",
            error: { type: "TimeoutError", message: "Connection timed out" },
          },
        },
        {
          attributes: {
            trace_id: "err-2",
            resource_name: "POST /api/orders",
            duration: 300_000_000,
            timestamp: "2024-01-01T00:01:00Z",
            error: { type: "ValidationError", message: "Invalid payload" },
          },
        },
      ],
    });

    const result = await traceErrorsHandler(
      { service: "web", timeframe: "1h", environment: "production" },
      ctx,
    );

    expect(result.content).toContain("trace_id,resource,error_type,error_message,timestamp,duration_ms");
    expect(result.content).toContain("err-1");
    expect(result.content).toContain("TimeoutError");
    expect(result.hints).toContain("2 error traces in timeframe");
    expect(result.hints).toContain("2 distinct error type(s)");
  });

  it("throws noDataError when no errors found", async () => {
    const ctx = createMockContext();
    (ctx.provider.searchSpansAdvanced as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });

    await expect(
      traceErrorsHandler({ service: "web", timeframe: "1h", environment: "production" }, ctx),
    ).rejects.toThrow("No data found");
  });

  it("reports top error type in hints", async () => {
    const ctx = createMockContext();
    (ctx.provider.searchSpansAdvanced as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        { attributes: { trace_id: "e1", resource_name: "r1", duration: 100_000_000, error: { type: "NullPointerException", message: "NPE" } } },
        { attributes: { trace_id: "e2", resource_name: "r2", duration: 100_000_000, error: { type: "NullPointerException", message: "NPE" } } },
        { attributes: { trace_id: "e3", resource_name: "r3", duration: 100_000_000, error: { type: "TimeoutError", message: "timeout" } } },
      ],
    });

    const result = await traceErrorsHandler(
      { service: "web", timeframe: "1h", environment: "production" },
      ctx,
    );

    expect(result.hints.some((h) => h.includes("NullPointerException") && h.includes("2"))).toBe(true);
  });
});
