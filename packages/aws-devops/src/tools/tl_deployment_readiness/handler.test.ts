import { describe, it, expect, vi, afterEach } from "vitest";
import { deploymentReadinessHandler } from "./handler.js";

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

describe("deploymentReadinessHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns readiness check", async () => {
    const ctx = makeCtx();
    ctx.provider.codepipeline.send.mockResolvedValueOnce({
      stageStates: [
        { stageName: "Source", latestExecution: { status: "Succeeded" } },
        { stageName: "Deploy", latestExecution: { status: "InProgress" } },
      ],
    });

    const result = await deploymentReadinessHandler({ pipeline_name: "test" }, ctx);
    expect(result.content).toContain("Succeeded");
    expect(result.content).toContain("InProgress");
  });

  it("throws on missing pipeline_name", async () => {
    const ctx = makeCtx();
    await expect(deploymentReadinessHandler({}, ctx)).rejects.toThrow();
  });

  it("throws when codepipeline API rejects with error", async () => {
    const ctx = makeCtx();
    ctx.provider.codepipeline.send.mockRejectedValueOnce(new Error("DevOps API error"));
    await expect(deploymentReadinessHandler({ pipeline_name: "test" }, ctx)).rejects.toThrow();
  });
});
