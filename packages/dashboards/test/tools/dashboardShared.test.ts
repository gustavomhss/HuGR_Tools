import { describe, it, expect } from "vitest";
import { dashboardSharedHandler } from "../../src/tools/dashboardShared.js";
import { createMockContext } from "./testHelpers.js";

describe("dashboardShared handler", () => {
  it("returns YAML with expected fields", async () => {
    const ctx = createMockContext();
    (ctx.provider.getSharedDashboard as ReturnType<typeof import("vitest").vi.fn>).mockResolvedValue({
      id: "share-1", dashboard_id: "dash-abc", public_url: "https://p.datadoghq.com/sb/xxx",
      share_type: "open", status: "active", author: { handle: "admin@co.com" },
    });
    const result = await dashboardSharedHandler({ token: "xxx-token", detail: "concise" }, ctx);
    expect(result.content).toContain("share-1");
    expect(result.content).toContain("https://p.datadoghq.com/sb/xxx");
    expect(result.content).toContain("active");
  });

  it("throws noDataError when not found", async () => {
    const ctx = createMockContext();
    (ctx.provider.getSharedDashboard as ReturnType<typeof import("vitest").vi.fn>).mockResolvedValue({});
    await expect(dashboardSharedHandler({ token: "bad-token", detail: "concise" }, ctx)).rejects.toThrow();
  });

  it("includes sharing status hint", async () => {
    const ctx = createMockContext();
    (ctx.provider.getSharedDashboard as ReturnType<typeof import("vitest").vi.fn>).mockResolvedValue({
      public_url: "https://p.datadoghq.com/sb/xxx", status: "active",
    });
    const result = await dashboardSharedHandler({ token: "xxx", detail: "concise" }, ctx);
    expect(result.hints).toEqual(expect.arrayContaining([expect.stringContaining("Sharing status: active")]));
  });
});
