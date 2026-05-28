import { describe, it, expect } from "vitest";
import { dashboardEmbedsHandler } from "../../src/tools/dashboardEmbeds.js";
import { createMockContext } from "./testHelpers.js";

describe("dashboardEmbeds handler", () => {
  it("returns CSV with correct headers and data", async () => {
    const ctx = createMockContext();
    (ctx.provider.listEmbeds as ReturnType<typeof import("vitest").vi.fn>).mockResolvedValue({
      embedded_graphs: [
        { embed_id: "emb-1", graph_title: "CPU Usage", dash_name: "Prod", revoked: false },
      ],
    });
    const result = await dashboardEmbedsHandler({ detail: "concise" }, ctx);
    expect(result.content).toContain("embed_id,graph_title,dash_name,revoked");
    expect(result.content).toContain("emb-1");
    expect(result.content).toContain("CPU Usage");
  });

  it("returns 0 embeds hint without error when empty", async () => {
    const ctx = createMockContext();
    const result = await dashboardEmbedsHandler({ detail: "concise" }, ctx);
    expect(result.hints).toEqual(expect.arrayContaining([expect.stringContaining("0 embeddable graphs configured")]));
  });

  it("truncates on large result sets", async () => {
    const ctx = createMockContext();
    const embeds = Array.from({ length: 15 }, (_, i) => ({ embed_id: `emb-${i}`, graph_title: `Graph ${i}` }));
    (ctx.provider.listEmbeds as ReturnType<typeof import("vitest").vi.fn>).mockResolvedValue({ embedded_graphs: embeds });
    const result = await dashboardEmbedsHandler({ detail: "concise" }, ctx);
    expect(result.hints).toEqual(expect.arrayContaining([expect.stringContaining("Showing 10 of 15 embeddable graphs")]));
  });
});
