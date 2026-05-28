import { describe, it, expect } from "vitest";
import { dashboardListItemsHandler } from "../../src/tools/dashboardListItems.js";
import { createMockContext } from "./testHelpers.js";

describe("dashboardListItems handler", () => {
  it("returns CSV with correct headers and data", async () => {
    const ctx = createMockContext();
    (ctx.provider.getDashboardListItems as ReturnType<typeof import("vitest").vi.fn>).mockResolvedValue({
      dashboards: [
        { id: "dash-1", title: "API Health", type: "custom_timeboard", author: { handle: "dev@co.com" }, is_shared: true, is_favorite: false, modified: "2024-06-01" },
      ],
    });
    const result = await dashboardListItemsHandler({ list_id: 42, detail: "concise" }, ctx);
    expect(result.content).toContain("id,title,type,author,is_shared,is_favorite,modified");
    expect(result.content).toContain("API Health");
    expect(result.content).toContain("custom_timeboard");
  });

  it("returns 0 items hint without error when empty", async () => {
    const ctx = createMockContext();
    const result = await dashboardListItemsHandler({ list_id: 42, detail: "concise" }, ctx);
    expect(result.hints).toEqual(expect.arrayContaining([expect.stringContaining("0 dashboards in list")]));
  });

  it("truncates on large result sets", async () => {
    const ctx = createMockContext();
    const dashboards = Array.from({ length: 15 }, (_, i) => ({ id: `d-${i}`, title: `Dash ${i}`, type: "custom_timeboard" }));
    (ctx.provider.getDashboardListItems as ReturnType<typeof import("vitest").vi.fn>).mockResolvedValue({ dashboards });
    const result = await dashboardListItemsHandler({ list_id: 42, detail: "concise" }, ctx);
    expect(result.hints).toEqual(expect.arrayContaining([expect.stringContaining("Showing 10 of 15 dashboards in list")]));
  });
});
