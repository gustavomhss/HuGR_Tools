import { describe, it, expect } from "vitest";
import { dashboardListHandler } from "../../src/tools/dashboardList.js";
import { createMockContext } from "./testHelpers.js";

describe("dashboardList handler", () => {
  it("returns CSV with correct headers and data", async () => {
    const ctx = createMockContext();
    (ctx.provider.listDashboards as ReturnType<typeof import("vitest").vi.fn>).mockResolvedValue({
      dashboards: [
        { id: "abc-123", title: "My Dashboard", layout_type: "ordered", author_handle: "user@co.com", created_at: "2024-01-01", modified_at: "2024-06-01" },
      ],
    });
    const result = await dashboardListHandler({ count: 30, start: 0, detail: "concise" }, ctx);
    expect(ctx.provider.listDashboards).toHaveBeenCalledWith({ count: 30, start: 0 });
    expect(result.content).toContain("abc-123");
    expect(result.content).toContain("My Dashboard");
    expect(result.content).toContain("ordered");
    expect(result.content).toContain("id,title,layout_type,author,created_at,modified_at");
  });

  it("throws noDataError on empty results", async () => {
    const ctx = createMockContext();
    (ctx.provider.listDashboards as ReturnType<typeof import("vitest").vi.fn>).mockResolvedValue({ dashboards: [] });
    await expect(dashboardListHandler({ count: 30, start: 0, detail: "concise" }, ctx)).rejects.toThrow();
  });

  it("truncates and hints on large result sets", async () => {
    const ctx = createMockContext();
    const dashboards = Array.from({ length: 15 }, (_, i) => ({
      id: `dash-${i}`, title: `Dashboard ${i}`, layout_type: "ordered", author_handle: "u@co.com",
    }));
    (ctx.provider.listDashboards as ReturnType<typeof import("vitest").vi.fn>).mockResolvedValue({ dashboards });
    const result = await dashboardListHandler({ count: 30, start: 0, detail: "concise" }, ctx);
    expect(result.hints).toEqual(expect.arrayContaining([expect.stringContaining("Showing 10 of 15 dashboards")]));
  });

  it("includes layout breakdown hint", async () => {
    const ctx = createMockContext();
    (ctx.provider.listDashboards as ReturnType<typeof import("vitest").vi.fn>).mockResolvedValue({
      dashboards: [
        { id: "a", layout_type: "ordered" },
        { id: "b", layout_type: "free" },
        { id: "c", layout_type: "ordered" },
      ],
    });
    const result = await dashboardListHandler({ count: 30, start: 0, detail: "concise" }, ctx);
    expect(result.hints).toEqual(expect.arrayContaining([
      expect.stringContaining("3 dashboards listed"),
      expect.stringContaining("Layout:"),
    ]));
  });
});
