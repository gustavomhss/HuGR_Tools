import { describe, it, expect, vi, afterEach } from "vitest";
import { pipelineHealthDashboardHandler } from "./handler.js";

vi.mock("@aws-sdk/client-codepipeline", () => ({
  CodePipelineClient: vi.fn(function() {}),
  ListPipelinesCommand: vi.fn(function() {}),
  GetPipelineStateCommand: vi.fn(function() {}),
}));

function makeCtx() {
  return {
    provider: {
      codepipeline: { send: vi.fn() },
      codebuild: { send: vi.fn() },
      ecr: { send: vi.fn() },
      ssm: { send: vi.fn() },
      autoscaling: { send: vi.fn() },
      xray: { send: vi.fn() },
    },
    user: { id: "test", tier: "enterprise" },
  } as any;
}

describe("pipelineHealthDashboardHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns pipeline health dashboard", async () => {
    const ctx = makeCtx();
    ctx.provider.codepipeline.send
      .mockResolvedValueOnce({ pipelines: [{ name: "my-pipeline" }] })
      .mockResolvedValueOnce({
        stageStates: [
          { stageName: "Source", latestExecution: { status: "Succeeded" } },
          { stageName: "Deploy", latestExecution: { status: "Succeeded" } },
        ],
      });

    const result = await pipelineHealthDashboardHandler({}, ctx);
    expect(result.content).toContain("my-pipeline");
    expect(result.content).toContain("Succeeded");
  });

  it("throws noDataError when no pipelines", async () => {
    const ctx = makeCtx();
    ctx.provider.codepipeline.send.mockResolvedValueOnce({ pipelines: [] });
    await expect(pipelineHealthDashboardHandler({}, ctx)).rejects.toThrow("No data found");
  });

  it("throws when codepipeline API rejects with error", async () => {
    const ctx = makeCtx();
    ctx.provider.codepipeline.send.mockRejectedValueOnce(new Error("DevOps API error"));
    await expect(pipelineHealthDashboardHandler({}, ctx)).rejects.toThrow();
  });
});
