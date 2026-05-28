import { describe, it, expect } from "vitest";
import { dashboardTemplateVarsHandler } from "../../src/tools/dashboardTemplateVars.js";
import { createMockContext } from "./testHelpers.js";

describe("dashboardTemplateVars handler", () => {
  it("returns CSV with extracted variable data", async () => {
    const ctx = createMockContext();
    (ctx.provider.getDashboard as ReturnType<typeof import("vitest").vi.fn>).mockResolvedValue({
      id: "abc-123",
      template_variables: [
        { name: "env", default: "production", prefix: "environment", type: "default" },
        { name: "service", default: "*", prefix: "service", type: "default" },
      ],
    });
    const result = await dashboardTemplateVarsHandler({ dashboard_id: "abc-123", detail: "concise" }, ctx);
    expect(result.content).toContain("name,default,prefix,type");
    expect(result.content).toContain("env");
    expect(result.content).toContain("production");
  });

  it("throws noDataError when dashboard not found", async () => {
    const ctx = createMockContext();
    (ctx.provider.getDashboard as ReturnType<typeof import("vitest").vi.fn>).mockResolvedValue({});
    await expect(dashboardTemplateVarsHandler({ dashboard_id: "nonexistent", detail: "concise" }, ctx)).rejects.toThrow();
  });

  it("returns 0 variables hint when dashboard exists but has none", async () => {
    const ctx = createMockContext();
    (ctx.provider.getDashboard as ReturnType<typeof import("vitest").vi.fn>).mockResolvedValue({ id: "abc", template_variables: [] });
    const result = await dashboardTemplateVarsHandler({ dashboard_id: "abc", detail: "concise" }, ctx);
    expect(result.hints).toEqual(expect.arrayContaining([expect.stringContaining("0 template variables")]));
  });

  it("truncates on large variable sets", async () => {
    const ctx = createMockContext();
    const vars = Array.from({ length: 15 }, (_, i) => ({ name: `var${i}`, default: `val${i}`, prefix: `pfx${i}` }));
    (ctx.provider.getDashboard as ReturnType<typeof import("vitest").vi.fn>).mockResolvedValue({ id: "abc", template_variables: vars });
    const result = await dashboardTemplateVarsHandler({ dashboard_id: "abc", detail: "concise" }, ctx);
    expect(result.hints).toEqual(expect.arrayContaining([expect.stringContaining("Showing 10 of 15 template variables")]));
  });
});
