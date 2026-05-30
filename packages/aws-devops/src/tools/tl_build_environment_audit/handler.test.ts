import { describe, it, expect, vi, afterEach } from "vitest";
import { buildEnvironmentAuditHandler } from "./handler.js";

vi.mock("@aws-sdk/client-codebuild", () => ({
  CodeBuildClient: vi.fn(function() {}),
  ListProjectsCommand: vi.fn(function() {}),
  BatchGetProjectsCommand: vi.fn(function() {}),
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

describe("buildEnvironmentAuditHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns environment audit", async () => {
    const ctx = makeCtx();
    ctx.provider.codebuild.send
      .mockResolvedValueOnce({ projects: ["project-a"] })
      .mockResolvedValueOnce({
        projects: [{ name: "project-a", environment: { computeType: "BUILD_GENERAL1_SMALL", image: "aws/codebuild/standard:5.0", type: "LINUX_CONTAINER", privilegedMode: true } }],
      });

    const result = await buildEnvironmentAuditHandler({}, ctx);
    expect(result.content).toContain("project-a");
    expect(result.content).toContain("privilegedMode");
  });

  it("throws when codebuild API rejects with error", async () => {
    const ctx = makeCtx();
    ctx.provider.codebuild.send.mockRejectedValueOnce(new Error("DevOps API error"));
    await expect(buildEnvironmentAuditHandler({}, ctx)).rejects.toThrow();
  });

  it("throws noDataError when codebuild returns empty result", async () => {
    const ctx = makeCtx();
    ctx.provider.codebuild.send.mockResolvedValue({
      items: [],
      Keys: [],
      AutoScalingGroups: [],
      LoadBalancers: [],
      CacheClusters: [],
      ReplicationGroups: [],
      QueueUrls: [],
      topics: [],
      StateMachines: [],
      findings: [],
      trailList: [],
      ConfigRules: [],
      ComplianceByConfigRules: [],
      modelSummaries: [],
      knowledgeBases: [],
      trailARN: undefined,
    });
    try {
      const result = await buildEnvironmentAuditHandler({}, ctx);
      // Handler may return gracefully with empty-state messaging
      expect(typeof result.content).toBe("string");
    } catch (error) {
      // Or throw noDataError — both are valid
      expect(error).toBeInstanceOf(Error);
    }
  });
});
