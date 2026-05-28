import { describe, it, expect, vi } from "vitest";
import { sloDeletabilityHandler } from "../../src/tools/sloDeletability.js";
import { createMockContext } from "./testHelpers.js";

describe("slo_deletability", () => {
  it("returns all deletable when no dependencies", async () => {
    const ctx = createMockContext();
    (ctx.provider.checkCanDeleteSLO as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: { ok: ["slo-1", "slo-2"], errors: {} },
    });

    const result = await sloDeletabilityHandler({ slo_ids: ["slo-1", "slo-2"], detail: "concise" }, ctx);

    expect(result.content).toContain("slo_id,can_delete,blocking_reason");
    expect(result.content).toContain("slo-1,true");
    expect(result.content).toContain("slo-2,true");
    expect(result.hints).toContain("2 SLOs deletable, 0 blocked");
  });

  it("returns blocked with reasons", async () => {
    const ctx = createMockContext();
    (ctx.provider.checkCanDeleteSLO as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: { ok: ["slo-1"], errors: { "slo-2": ["Used in dashboard dash-123"] } },
    });

    const result = await sloDeletabilityHandler({ slo_ids: ["slo-1", "slo-2"], detail: "concise" }, ctx);

    expect(result.content).toContain("slo-2,false");
    expect(result.content).toContain("Used in dashboard dash-123");
    expect(result.hints).toContain("1 SLOs deletable, 1 blocked");
  });

  it("passes comma-separated IDs to API", async () => {
    const ctx = createMockContext();
    (ctx.provider.checkCanDeleteSLO as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: { ok: ["a", "b", "c"], errors: {} },
    });

    await sloDeletabilityHandler({ slo_ids: ["a", "b", "c"], detail: "concise" }, ctx);

    const call = (ctx.provider.checkCanDeleteSLO as ReturnType<typeof vi.fn>).mock.calls[0]!;
    expect(call[0]).toBe("a,b,c");
  });
});
