import { describe, it, expect } from "vitest";
import { dashboardListDetailHandler } from "../../src/tools/dashboardListDetail.js";
import { createMockContext } from "./testHelpers.js";

describe("dashboardListDetail handler", () => {
  it("returns YAML with expected fields", async () => {
    const ctx = createMockContext();
    (ctx.provider.getDashboardList as ReturnType<typeof import("vitest").vi.fn>).mockResolvedValue({
      id: 42, name: "SRE Dashboards", type: "manual_dashboard_list", dashboard_count: 5,
      author: { handle: "admin@co.com" }, created: "2024-01-01", modified: "2024-06-01", is_favorite: true,
    });
    const result = await dashboardListDetailHandler({ list_id: 42, detail: "concise" }, ctx);
    expect(result.content).toContain("SRE Dashboards");
    expect(result.content).toContain("dashboard_count: 5");
    expect(result.content).toContain("is_favorite: true");
  });

  it("throws noDataError when not found", async () => {
    const ctx = createMockContext();
    (ctx.provider.getDashboardList as ReturnType<typeof import("vitest").vi.fn>).mockResolvedValue({});
    await expect(dashboardListDetailHandler({ list_id: 999, detail: "concise" }, ctx)).rejects.toThrow();
  });

  it("includes dashboard count hint", async () => {
    const ctx = createMockContext();
    (ctx.provider.getDashboardList as ReturnType<typeof import("vitest").vi.fn>).mockResolvedValue({
      id: 42, name: "Test", dashboard_count: 3,
    });
    const result = await dashboardListDetailHandler({ list_id: 42, detail: "concise" }, ctx);
    expect(result.hints).toEqual(expect.arrayContaining([expect.stringContaining("3 dashboards")]));
  });
});
