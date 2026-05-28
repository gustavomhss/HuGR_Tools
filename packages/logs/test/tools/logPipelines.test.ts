import { describe, it, expect, vi } from "vitest";
import { logPipelinesHandler } from "../../src/tools/logPipelines.js";
import { createMockContext } from "./testHelpers.js";

describe("log_pipelines", () => {
  it("returns CSV with pipeline configuration", async () => {
    const ctx = createMockContext();
    (ctx.provider.getLogPipelineOrder as ReturnType<typeof vi.fn>).mockResolvedValue({
      pipeline_ids: ["pipe-1", "pipe-2"],
    });
    (ctx.provider.listLogPipelines as ReturnType<typeof vi.fn>).mockResolvedValue([
      { id: "pipe-1", name: "JSON Parser", filter: { query: "source:app" }, processors: [{}, {}, {}], is_enabled: true },
      { id: "pipe-2", name: "Error Enrichment", filter: { query: "status:error" }, processors: [{}], is_enabled: false },
    ]);

    const result = await logPipelinesHandler(
      { detail: "concise" },
      ctx,
    );

    expect(result.content).toContain("name,filter_query,processors_count,is_enabled,order");
    expect(result.content).toContain("JSON Parser");
    expect(result.content).toContain("Error Enrichment");
    expect(result.hints).toContain("2 pipelines configured");
  });

  it("handles empty pipelines", async () => {
    const ctx = createMockContext();
    (ctx.provider.getLogPipelineOrder as ReturnType<typeof vi.fn>).mockResolvedValue({
      pipeline_ids: [],
    });
    (ctx.provider.listLogPipelines as ReturnType<typeof vi.fn>).mockResolvedValue([]);

    const result = await logPipelinesHandler(
      { detail: "concise" },
      ctx,
    );

    // Should NOT throw — just report 0 pipelines
    expect(result.hints).toContain("0 pipelines configured");
  });

  it("reports enabled/disabled counts", async () => {
    const ctx = createMockContext();
    (ctx.provider.getLogPipelineOrder as ReturnType<typeof vi.fn>).mockResolvedValue({
      pipeline_ids: ["p1", "p2", "p3"],
    });
    (ctx.provider.listLogPipelines as ReturnType<typeof vi.fn>).mockResolvedValue([
      { id: "p1", name: "Pipeline A", filter: { query: "*" }, processors: [{}], is_enabled: true },
      { id: "p2", name: "Pipeline B", filter: { query: "*" }, processors: [{}], is_enabled: true },
      { id: "p3", name: "Pipeline C", filter: { query: "*" }, processors: [{}], is_enabled: false },
    ]);

    const result = await logPipelinesHandler(
      { detail: "concise" },
      ctx,
    );

    expect(result.hints).toContain("2 enabled, 1 disabled");
  });

  it("handles null listLogPipelines response", async () => {
    const ctx = createMockContext();
    (ctx.provider.getLogPipelineOrder as ReturnType<typeof vi.fn>).mockResolvedValue({
      pipeline_ids: ["p1"],
    });
    (ctx.provider.listLogPipelines as ReturnType<typeof vi.fn>).mockResolvedValue(null);

    const result = await logPipelinesHandler(
      { detail: "concise" },
      ctx,
    );

    expect(result.hints).toContain("0 pipelines configured");
  });

  it("shows 'unknown' for is_enabled when not provided", async () => {
    const ctx = createMockContext();
    (ctx.provider.getLogPipelineOrder as ReturnType<typeof vi.fn>).mockResolvedValue({
      pipeline_ids: ["p1"],
    });
    (ctx.provider.listLogPipelines as ReturnType<typeof vi.fn>).mockResolvedValue([
      { id: "p1", name: "Pipeline X", filter: { query: "*" }, processors: [] },
    ]);

    const result = await logPipelinesHandler(
      { detail: "concise" },
      ctx,
    );

    expect(result.content).toContain("unknown");
  });
});
