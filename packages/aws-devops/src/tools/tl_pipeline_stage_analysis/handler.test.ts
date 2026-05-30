import { describe, it, expect, vi, afterEach } from "vitest";
import { pipelineStageAnalysisHandler } from "./handler.js";

vi.mock("@aws-sdk/client-codepipeline", () => ({
  CodePipelineClient: vi.fn(function() {}),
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

describe("pipelineStageAnalysisHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns stage analysis", async () => {
    const ctx = makeCtx();
    ctx.provider.codepipeline.send.mockResolvedValueOnce({
      stageStates: [
        { stageName: "Source", latestExecution: { status: "Succeeded" }, actionStates: [{ actionName: "S3Source", latestExecution: { status: "Succeeded" } }] },
        { stageName: "Build", latestExecution: { status: "Failed" }, actionStates: [{ actionName: "CBBuild", latestExecution: { status: "Failed", errorDetails: { message: "Build failed" } } }] },
      ],
    });

    const result = await pipelineStageAnalysisHandler({ pipeline_name: "test" }, ctx);
    expect(result.content).toContain("Source");
    expect(result.content).toContain("Failed");
  });

  it("throws on missing pipeline_name", async () => {
    const ctx = makeCtx();
    await expect(pipelineStageAnalysisHandler({}, ctx)).rejects.toThrow();
  });

  it("throws when codepipeline API rejects with error", async () => {
    const ctx = makeCtx();
    ctx.provider.codepipeline.send.mockRejectedValueOnce(new Error("DevOps API error"));
    await expect(pipelineStageAnalysisHandler({ pipeline_name: "test" }, ctx)).rejects.toThrow();
  });
});
