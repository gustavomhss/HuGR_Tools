import { describe, it, expect, vi, afterEach } from "vitest";
import { buildProjectInventoryHandler } from "./handler.js";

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

describe("buildProjectInventoryHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns project inventory", async () => {
    const ctx = makeCtx();
    ctx.provider.codebuild.send
      .mockResolvedValueOnce({ projects: ["my-build-project"] })
      .mockResolvedValueOnce({
        projects: [{ name: "my-build-project", environment: { computeType: "BUILD_GENERAL1_SMALL", image: "aws/codebuild/standard:7.0", type: "LINUX_CONTAINER" } }],
      });

    const result = await buildProjectInventoryHandler({}, ctx);
    expect(result.content).toContain("my-build-project");
    expect(result.content).toContain("LINUX_CONTAINER");
  });

  it("throws noDataError when no projects", async () => {
    const ctx = makeCtx();
    ctx.provider.codebuild.send.mockResolvedValueOnce({ projects: [] });
    await expect(buildProjectInventoryHandler({}, ctx)).rejects.toThrow("No data found");
  });

  it("throws when codebuild API rejects with error", async () => {
    const ctx = makeCtx();
    ctx.provider.codebuild.send.mockRejectedValueOnce(new Error("DevOps API error"));
    await expect(buildProjectInventoryHandler({}, ctx)).rejects.toThrow();
  });
});
