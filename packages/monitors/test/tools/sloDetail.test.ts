import { describe, it, expect, vi } from "vitest";
import { sloDetailHandler } from "../../src/tools/sloDetail.js";
import { createMockContext } from "./testHelpers.js";

describe("slo_detail", () => {
  it("returns YAML with SLO details and status", async () => {
    const ctx = createMockContext();
    (ctx.provider.getSLO as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: {
        id: "slo-1",
        name: "API Availability",
        type: "metric",
        description: "Tracks API uptime",
        thresholds: [{ target: 99.9, timeframe: "30d" }],
        tags: ["service:api"],
        monitor_ids: [123, 456],
      },
    });
    (ctx.provider.getSLOStatus as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: {
        attributes: {
          overall_status: "ok",
          sli_value: 99.95,
          error_budget_remaining: 45.2,
        },
      },
    });

    const result = await sloDetailHandler({ slo_id: "slo-1", timeframe: "30d", detail: "concise" }, ctx);

    expect(result.content).toContain("API Availability");
    expect(result.content).toContain("99.9");
    expect(result.content).toContain("99.95");
    expect(result.hints).toContain("SLO status: ok");
    expect(result.hints.some((h: string) => h.includes("Error budget remaining:"))).toBe(true);
  });

  it("throws noDataError when SLO not found", async () => {
    const ctx = createMockContext();
    (ctx.provider.getSLO as ReturnType<typeof vi.fn>).mockResolvedValue({ data: {} });
    (ctx.provider.getSLOStatus as ReturnType<typeof vi.fn>).mockResolvedValue({ data: {} });

    await expect(
      sloDetailHandler({ slo_id: "nonexistent", timeframe: "30d", detail: "concise" }, ctx),
    ).rejects.toThrow("No data found");
  });

  it("passes timeframe to getSLOStatus", async () => {
    const ctx = createMockContext();
    (ctx.provider.getSLO as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: { id: "slo-1", name: "test", type: "metric" },
    });
    (ctx.provider.getSLOStatus as ReturnType<typeof vi.fn>).mockResolvedValue({ data: {} });

    await sloDetailHandler({ slo_id: "slo-1", timeframe: "7d", detail: "concise" }, ctx);

    const call = (ctx.provider.getSLOStatus as ReturnType<typeof vi.fn>).mock.calls[0]!;
    expect(call[0]).toBe("slo-1");
    // from and to should be number timestamps
    expect(typeof call[1]).toBe("number");
    expect(typeof call[2]).toBe("number");
    // Window should be ~7 days
    const windowMs = call[2] - call[1];
    expect(windowMs).toBeCloseTo(7 * 24 * 60 * 60_000, -3);
  });
});
