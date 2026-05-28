import { describe, it, expect } from "vitest";
import { dashboardDeletedHandler } from "../../src/tools/dashboardDeleted.js";
import { createMockContext } from "./testHelpers.js";

describe("dashboardDeleted handler", () => {
  it("returns CSV with correct headers and data", async () => {
    const ctx = createMockContext();
    (ctx.provider.listDashboards as ReturnType<typeof import("vitest").vi.fn>).mockResolvedValue({
      dashboards: [
        { id: "del-1", title: "Old Dashboard", author_handle: "user@co.com", created_at: "2024-01-01", modified_at: "2024-06-01" },
      ],
    });
    const result = await dashboardDeletedHandler({ count: 30, start: 0, detail: "concise" }, ctx);
    expect(ctx.provider.listDashboards).toHaveBeenCalledWith({ filterDeleted: true, count: 30, start: 0 });
    expect(result.content).toContain("id,title,author,created_at,modified_at");
    expect(result.content).toContain("Old Dashboard");
  });

  it("returns 0 deleted hint without error when empty", async () => {
    const ctx = createMockContext();
    const result = await dashboardDeletedHandler({ count: 30, start: 0, detail: "concise" }, ctx);
    expect(result.hints).toEqual(expect.arrayContaining([expect.stringContaining("0 deleted dashboards listed")]));
  });

  it("truncates on large result sets", async () => {
    const ctx = createMockContext();
    const dashboards = Array.from({ length: 15 }, (_, i) => ({ id: `del-${i}`, title: `Deleted ${i}` }));
    (ctx.provider.listDashboards as ReturnType<typeof import("vitest").vi.fn>).mockResolvedValue({ dashboards });
    const result = await dashboardDeletedHandler({ count: 30, start: 0, detail: "concise" }, ctx);
    expect(result.hints).toEqual(expect.arrayContaining([expect.stringContaining("Showing 10 of 15 deleted dashboards")]));
  });
});
