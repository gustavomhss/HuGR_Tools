import { describe, it, expect, vi, afterEach } from "vitest";
import { buildFailureTriageHandler } from "./handler.js";

vi.mock("@aws-sdk/client-codebuild", () => ({
  CodeBuildClient: vi.fn(function() {}),
  ListBuildsForProjectCommand: vi.fn(function() {}),
  BatchGetBuildsCommand: vi.fn(function() {}),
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

describe("buildFailureTriageHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns build failure triage", async () => {
    const ctx = makeCtx();
    ctx.provider.codebuild.send
      .mockResolvedValueOnce({ ids: ["proj:build-1"] })
      .mockResolvedValueOnce({
        builds: [{ id: "proj:build-1", buildStatus: "FAILED", phases: [{ phaseType: "BUILD", phaseStatus: "FAILED" }] }],
      });

    const result = await buildFailureTriageHandler({ project_name: "proj" }, ctx);
    expect(result.content).toContain("FAILED");
    expect(result.content).toContain("BUILD");
  });

  it("throws on missing project_name", async () => {
    const ctx = makeCtx();
    await expect(buildFailureTriageHandler({}, ctx)).rejects.toThrow();
  });

  it("throws when codebuild API rejects with error", async () => {
    const ctx = makeCtx();
    ctx.provider.codebuild.send.mockRejectedValueOnce(new Error("DevOps API error"));
    await expect(buildFailureTriageHandler({ project_name: "proj" }, ctx)).rejects.toThrow();
  });
});
