import { describe, it, expect } from "vitest";
import { dashboardListsHandler } from "../../src/tools/dashboardLists.js";
import { createMockContext } from "./testHelpers.js";

describe("dashboardLists handler", () => {
  it("returns CSV with correct headers and data", async () => {
    const ctx = createMockContext();
    (ctx.provider.listDashboardLists as ReturnType<typeof import("vitest").vi.fn>).mockResolvedValue({
      dashboard_lists: [
        { id: 1, name: "SRE Dashboards", dashboard_count: 5, author: { handle: "admin@co.com" }, created: "2024-01-01", modified: "2024-06-01" },
      ],
    });
    const result = await dashboardListsHandler({ detail: "concise" }, ctx);
    expect(result.content).toContain("id,name,dashboard_count,author,created,modified");
    expect(result.content).toContain("SRE Dashboards");
  });

  it("returns 0 lists hint without error when empty", async () => {
    const ctx = createMockContext();
    const result = await dashboardListsHandler({ detail: "concise" }, ctx);
    expect(result.hints).toEqual(expect.arrayContaining([expect.stringContaining("0 dashboard lists")]));
  });

  it("truncates on large result sets", async () => {
    const ctx = createMockContext();
    const lists = Array.from({ length: 15 }, (_, i) => ({ id: i, name: `List ${i}`, dashboard_count: i }));
    (ctx.provider.listDashboardLists as ReturnType<typeof import("vitest").vi.fn>).mockResolvedValue({ dashboard_lists: lists });
    const result = await dashboardListsHandler({ detail: "concise" }, ctx);
    expect(result.hints).toEqual(expect.arrayContaining([expect.stringContaining("Showing 10 of 15 dashboard lists")]));
  });
});
