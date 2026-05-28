import { describe, it, expect, vi } from "vitest";
import { sloHistoryHandler } from "../../src/tools/sloHistory.js";
import { createMockContext } from "./testHelpers.js";

describe("slo_history", () => {
  it("returns YAML with SLO history data", async () => {
    const ctx = createMockContext();
    (ctx.provider.getSLOHistory as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: {
        overall: { name: "overall", sli_value: 99.95, target: 99.9 },
        groups: [
          { name: "group-a", sli_value: 99.8, target: 99.9 },
          { name: "group-b", sli_value: 99.99, target: 99.9 },
        ],
        from_ts: 1709200000,
        to_ts: 1709800000,
      },
    });

    const result = await sloHistoryHandler({ slo_id: "slo-1", timeframe: "7d", detail: "concise" }, ctx);

    expect(result.content).toContain("99.95");
    expect(result.content).toContain("group-a");
    expect(result.content).toContain("group-b");
    expect(result.hints).toContain("SLO history for 7d");
    expect(result.hints.some((h: string) => h.includes("Min SLI: 99.8%"))).toBe(true);
  });

  it("throws noDataError when no history data", async () => {
    const ctx = createMockContext();
    (ctx.provider.getSLOHistory as ReturnType<typeof vi.fn>).mockResolvedValue({});

    await expect(
      sloHistoryHandler({ slo_id: "slo-1", timeframe: "30d", detail: "concise" }, ctx),
    ).rejects.toThrow("No data found");
  });

  it("reports group count in hints", async () => {
    const ctx = createMockContext();
    (ctx.provider.getSLOHistory as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: {
        overall: { sli_value: 99.9 },
        groups: [
          { name: "g1", sli_value: 99.5 },
          { name: "g2", sli_value: 99.9 },
          { name: "g3", sli_value: 99.7 },
        ],
      },
    });

    const result = await sloHistoryHandler({ slo_id: "slo-1", timeframe: "30d", detail: "concise" }, ctx);

    expect(result.hints).toContain("3 groups tracked");
  });
});
