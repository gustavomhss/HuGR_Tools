import { describe, it, expect } from "vitest";
import { dashboardDetailHandler } from "../../src/tools/dashboardDetail.js";
import { createMockContext } from "./testHelpers.js";

describe("dashboardDetail handler", () => {
  it("returns YAML with expected fields", async () => {
    const ctx = createMockContext();
    (ctx.provider.getDashboard as ReturnType<typeof import("vitest").vi.fn>).mockResolvedValue({
      id: "abc-123", title: "Prod Dashboard", layout_type: "ordered", description: "Main",
      widgets: [{ id: 1 }, { id: 2 }], template_variables: [{ name: "env" }],
      author_handle: "user@co.com", tags: ["team:sre"],
    });
    const result = await dashboardDetailHandler({ dashboard_id: "abc-123", detail: "concise" }, ctx);
    expect(result.content).toContain("abc-123");
    expect(result.content).toContain("Prod Dashboard");
    expect(result.content).toContain("ordered");
    expect(result.content).toContain("widget_count: 2");
    expect(result.content).toContain("template_variable_count: 1");
  });

  it("throws noDataError when not found", async () => {
    const ctx = createMockContext();
    (ctx.provider.getDashboard as ReturnType<typeof import("vitest").vi.fn>).mockResolvedValue({});
    await expect(dashboardDetailHandler({ dashboard_id: "nonexistent", detail: "concise" }, ctx)).rejects.toThrow();
  });

  it("includes widget and template variable count hints", async () => {
    const ctx = createMockContext();
    (ctx.provider.getDashboard as ReturnType<typeof import("vitest").vi.fn>).mockResolvedValue({
      id: "abc", layout_type: "free", widgets: [{ id: 1 }], template_variables: [],
    });
    const result = await dashboardDetailHandler({ dashboard_id: "abc", detail: "concise" }, ctx);
    expect(result.hints).toEqual(expect.arrayContaining([
      expect.stringContaining("1 widgets configured"),
      expect.stringContaining("0 template variables defined"),
    ]));
  });
});
