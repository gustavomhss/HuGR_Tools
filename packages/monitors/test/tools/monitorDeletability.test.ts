import { describe, it, expect, vi } from "vitest";
import { monitorDeletabilityHandler } from "../../src/tools/monitorDeletability.js";
import { createMockContext } from "./testHelpers.js";

describe("monitor_deletability", () => {
  it("returns all deletable when no dependencies", async () => {
    const ctx = createMockContext();
    (ctx.provider.checkCanDeleteMonitor as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: { ok: [100, 200], errors: {} },
    });

    const result = await monitorDeletabilityHandler({ monitor_ids: [100, 200], detail: "concise" }, ctx);

    expect(result.content).toContain("monitor_id,can_delete,blocking_reason");
    expect(result.content).toContain("100,true");
    expect(result.content).toContain("200,true");
    expect(result.hints).toContain("2 monitors deletable, 0 blocked");
  });

  it("returns blocked with reasons when dependencies exist", async () => {
    const ctx = createMockContext();
    (ctx.provider.checkCanDeleteMonitor as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: { ok: [100], errors: { "200": ["Referenced by SLO slo-abc"] } },
    });

    const result = await monitorDeletabilityHandler({ monitor_ids: [100, 200], detail: "concise" }, ctx);

    expect(result.content).toContain("100,true");
    expect(result.content).toContain("200,false");
    expect(result.content).toContain("Referenced by SLO slo-abc");
    expect(result.hints).toContain("1 monitors deletable, 1 blocked");
  });

  it("passes monitor_ids to API", async () => {
    const ctx = createMockContext();
    (ctx.provider.checkCanDeleteMonitor as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: { ok: [1, 2, 3], errors: {} },
    });

    await monitorDeletabilityHandler({ monitor_ids: [1, 2, 3], detail: "concise" }, ctx);

    const call = (ctx.provider.checkCanDeleteMonitor as ReturnType<typeof vi.fn>).mock.calls[0]!;
    expect(call[0]).toEqual([1, 2, 3]);
  });
});
