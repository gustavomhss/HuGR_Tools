import { describe, it, expect, vi, afterEach } from "vitest";
import { ecrLifecycleAuditHandler } from "./handler.js";

vi.mock("@aws-sdk/client-ecr", () => ({
  ECRClient: vi.fn(function() {}),
  DescribeRepositoriesCommand: vi.fn(function() {}),
  GetLifecyclePolicyCommand: vi.fn(function() {}),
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

describe("ecrLifecycleAuditHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns lifecycle audit", async () => {
    const ctx = makeCtx();
    ctx.provider.ecr.send
      .mockResolvedValueOnce({ repositories: [{ repositoryName: "my-app", repositoryUri: "123.dkr.ecr.us-east-1.amazonaws.com/my-app" }] })
      .mockResolvedValueOnce({
        lifecyclePolicyText: JSON.stringify({ rules: [{ rulePriority: 1, description: "Keep last 10" }] }),
      });

    const result = await ecrLifecycleAuditHandler({ repository_name: "my-app" }, ctx);
    expect(result.content).toContain("my-app");
    expect(result.content).toContain("Keep last 10");
  });

  it("throws on missing repository_name", async () => {
    const ctx = makeCtx();
    await expect(ecrLifecycleAuditHandler({}, ctx)).rejects.toThrow();
  });

  it("throws when ecr API rejects with error", async () => {
    const ctx = makeCtx();
    ctx.provider.ecr.send.mockRejectedValueOnce(new Error("DevOps API error"));
    await expect(ecrLifecycleAuditHandler({ repository_name: "my-app" }, ctx)).rejects.toThrow();
  });
});
