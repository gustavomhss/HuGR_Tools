import { describe, it, expect, vi } from "vitest";
import { logVolumeHandler } from "../../src/tools/logVolume.js";
import { createMockContext } from "./testHelpers.js";

describe("log_volume", () => {
  it("returns CSV with volume breakdown", async () => {
    const ctx = createMockContext();
    (ctx.provider.aggregateLogs as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: {
        buckets: [
          { by: { service: "checkout", source: "java", status: "info" }, computes: { c0: 5000 } },
          { by: { service: "checkout", source: "java", status: "error" }, computes: { c0: 500 } },
          { by: { service: "payments", source: "python", status: "info" }, computes: { c0: 3000 } },
        ],
      },
    });

    const result = await logVolumeHandler(
      { environment: "production", timeframe: "1h", detail: "concise" },
      ctx,
    );

    expect(result.content).toContain("service,source,status,count,pct_of_total");
    expect(result.content).toContain("checkout");
    expect(result.content).toContain("5000");
    expect(result.hints).toContain("Total: 8500 logs in 1h");
  });

  it("throws noDataError when no volume data", async () => {
    const ctx = createMockContext();
    (ctx.provider.aggregateLogs as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: { buckets: [] },
    });

    await expect(
      logVolumeHandler(
        { environment: "production", timeframe: "1h", detail: "concise" },
        ctx,
      ),
    ).rejects.toThrow("No data found");
  });

  it("truncates rows at maxResults boundary in concise mode", async () => {
    const ctx = createMockContext();
    // Create 15 buckets — more than concise limit of 10
    const buckets = Array.from({ length: 15 }, (_, i) => ({
      by: { service: `svc-${i}`, source: "java", status: "info" },
      computes: { c0: 1000 - i * 10 },
    }));
    (ctx.provider.aggregateLogs as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: { buckets },
    });

    const result = await logVolumeHandler(
      { environment: "production", timeframe: "1h", detail: "concise" },
      ctx,
    );

    // Should show max 10 rows in concise mode
    expect(result.content).toContain("svc-0");
    expect(result.content).toContain("svc-9");
    expect(result.content).not.toContain("svc-10");
  });

  it("filters by service when provided", async () => {
    const ctx = createMockContext();
    (ctx.provider.aggregateLogs as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: {
        buckets: [
          { by: { service: "api-gateway", source: "go", status: "info" }, computes: { c0: 2000 } },
        ],
      },
    });

    await logVolumeHandler(
      { service: "api-gateway", environment: "production", timeframe: "1h", detail: "concise" },
      ctx,
    );

    const call = (ctx.provider.aggregateLogs as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(call.filter.query).toContain("service:api-gateway");
    expect(call.filter.query).toContain("env:production");
  });
});
