import { describe, it, expect, vi } from "vitest";
import { sloListHandler } from "../../src/tools/sloList.js";
import { createMockContext } from "./testHelpers.js";

describe("slo_list", () => {
  it("returns CSV with SLOs", async () => {
    const ctx = createMockContext();
    (ctx.provider.searchSLOs as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: {
        attributes: {
          slos: [
            {
              data: { id: "slo-1", name: "API Availability", type: "metric", thresholds: [{ target: 99.9, timeframe: "7d" }], overall_status: [{ status: "ok", sli_value: 99.95 }], tags: ["service:api"] },
              status: { state: "ok", sli_value: 99.95 },
            },
            {
              data: { id: "slo-2", name: "DB Latency", type: "monitor", thresholds: [{ target: 99.0 }], overall_status: [{ status: "breached", sli_value: 98.5 }], tags: ["service:db"] },
              status: { state: "breached", sli_value: 98.5 },
            },
          ],
        },
      },
    });

    const result = await sloListHandler({ limit: 20, detail: "concise" }, ctx);

    expect(result.content).toContain("id,name,type,target_pct,current_pct,status,tags");
    expect(result.content).toContain("API Availability");
    expect(result.content).toContain("99.95");
    expect(result.hints).toContain("Found 2 SLOs");
  });

  it("throws noDataError when no SLOs found", async () => {
    const ctx = createMockContext();
    (ctx.provider.searchSLOs as ReturnType<typeof vi.fn>).mockResolvedValue({ data: { attributes: { slos: [] } } });

    await expect(
      sloListHandler({ limit: 20, detail: "concise" }, ctx),
    ).rejects.toThrow("No data found");
  });

  it("counts breaching SLOs in hints", async () => {
    const ctx = createMockContext();
    (ctx.provider.searchSLOs as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: {
        attributes: {
          slos: [
            { data: { id: "1", name: "s1", type: "metric", thresholds: [{ target: 99.9 }], tags: [] }, status: { state: "breached", sli_value: 99.0 } },
            { data: { id: "2", name: "s2", type: "metric", thresholds: [{ target: 99.0 }], tags: [] }, status: { state: "ok", sli_value: 99.5 } },
          ],
        },
      },
    });

    const result = await sloListHandler({ limit: 20, detail: "concise" }, ctx);

    expect(result.hints).toContain("1 breaching target");
  });

  it("truncates to 10 rows in concise mode", async () => {
    const ctx = createMockContext();
    const slos = Array.from({ length: 15 }, (_, i) => ({
      data: { id: `slo-${i}`, name: `SLO ${i}`, type: "metric", thresholds: [{ target: 99.9 }], tags: [] },
      status: { state: "ok", sli_value: 99.95 },
    }));
    (ctx.provider.searchSLOs as ReturnType<typeof vi.fn>).mockResolvedValue({ data: { attributes: { slos } } });

    const result = await sloListHandler({ limit: 20, detail: "concise" }, ctx);

    expect(result.hints).toContain("Showing 10 of 15 SLOs");
  });
});
