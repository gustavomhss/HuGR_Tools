import { describe, it, expect } from "vitest";
import { dashboardEmbedDetailHandler } from "../../src/tools/dashboardEmbedDetail.js";
import { createMockContext } from "./testHelpers.js";

describe("dashboardEmbedDetail handler", () => {
  it("returns YAML with expected fields", async () => {
    const ctx = createMockContext();
    (ctx.provider.getEmbed as ReturnType<typeof import("vitest").vi.fn>).mockResolvedValue({
      embed_id: "emb-1", graph_title: "CPU Usage", html: "<iframe>...</iframe>",
      dash_name: "Prod", dash_url: "/dashboard/abc", revoked: false,
    });
    const result = await dashboardEmbedDetailHandler({ embed_id: "emb-1", detail: "concise" }, ctx);
    expect(result.content).toContain("emb-1");
    expect(result.content).toContain("CPU Usage");
    expect(result.content).toContain("<iframe>...</iframe>");
  });

  it("throws noDataError when not found", async () => {
    const ctx = createMockContext();
    (ctx.provider.getEmbed as ReturnType<typeof import("vitest").vi.fn>).mockResolvedValue({});
    await expect(dashboardEmbedDetailHandler({ embed_id: "nonexistent", detail: "concise" }, ctx)).rejects.toThrow();
  });

  it("includes embed status hint", async () => {
    const ctx = createMockContext();
    (ctx.provider.getEmbed as ReturnType<typeof import("vitest").vi.fn>).mockResolvedValue({
      embed_id: "emb-1", revoked: true,
    });
    const result = await dashboardEmbedDetailHandler({ embed_id: "emb-1", detail: "concise" }, ctx);
    expect(result.hints).toEqual(expect.arrayContaining([expect.stringContaining("Embed status: revoked")]));
  });
});
