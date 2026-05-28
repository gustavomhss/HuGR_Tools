import { describe, it, expect, vi } from "vitest";
import { sloCorrectionsHandler } from "../../src/tools/sloCorrections.js";
import { createMockContext } from "./testHelpers.js";

describe("slo_corrections", () => {
  it("returns CSV with corrections", async () => {
    const ctx = createMockContext();
    (ctx.provider.getSLOCorrections as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        {
          id: "corr-1",
          attributes: { category: "planned_maintenance", description: "DB migration", start: 1709200000, end: 1709207200, duration: 7200, creator: { email: "ops@co.com" } },
        },
        {
          id: "corr-2",
          attributes: { category: "deployment", description: "Bad deploy", start: 1709300000, end: 1709303600, duration: 3600, creator: { email: "dev@co.com" } },
        },
      ],
    });

    const result = await sloCorrectionsHandler({ slo_id: "slo-1", detail: "concise" }, ctx);

    expect(result.content).toContain("id,category,description,start,end,duration_s,created_by");
    expect(result.content).toContain("planned_maintenance");
    expect(result.content).toContain("DB migration");
    expect(result.hints).toContain("2 corrections for SLO");
    expect(result.hints.some((h: string) => h.includes("Total correction time: 3h"))).toBe(true);
  });

  it("handles empty corrections (valid state)", async () => {
    const ctx = createMockContext();
    (ctx.provider.getSLOCorrections as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });

    const result = await sloCorrectionsHandler({ slo_id: "slo-1", detail: "concise" }, ctx);

    expect(result.hints).toContain("0 corrections for SLO");
  });

  it("truncates to 10 rows in concise mode", async () => {
    const ctx = createMockContext();
    const data = Array.from({ length: 15 }, (_, i) => ({
      id: `corr-${i}`, attributes: { category: "deployment", description: `Fix ${i}`, start: 1709200000, end: 1709203600, duration: 3600, creator: { email: "dev@co.com" } },
    }));
    (ctx.provider.getSLOCorrections as ReturnType<typeof vi.fn>).mockResolvedValue({ data });

    const result = await sloCorrectionsHandler({ slo_id: "slo-x", detail: "concise" }, ctx);

    expect(result.hints).toContain("Showing 10 of 15 corrections for SLO");
  });

  it("passes slo_id to API", async () => {
    const ctx = createMockContext();
    (ctx.provider.getSLOCorrections as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });

    await sloCorrectionsHandler({ slo_id: "slo-abc", detail: "concise" }, ctx);

    const call = (ctx.provider.getSLOCorrections as ReturnType<typeof vi.fn>).mock.calls[0]!;
    expect(call[0]).toBe("slo-abc");
  });
});
