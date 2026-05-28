import { describe, it, expect, vi, afterEach } from "vitest";
import { eksFargateProfilesHandler } from "./handler.js";

vi.mock("@aws-sdk/client-eks", () => ({
  EKSClient: vi.fn(function() {}),
  ListFargateProfilesCommand: vi.fn(function() {}),
  DescribeFargateProfileCommand: vi.fn(function() {}),
}));

function makeCtx() {
  return {
    provider: {
      ecs: { send: vi.fn() },
      eks: { send: vi.fn() },
    },
    user: { id: "test", tier: "enterprise" },
  } as any;
}

describe("eksFargateProfilesHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns Fargate profiles with selectors", async () => {
    const ctx = makeCtx();
    ctx.provider.eks.send
      .mockResolvedValueOnce({ fargateProfileNames: ["default"] })
      .mockResolvedValueOnce({
        fargateProfile: {
          fargateProfileName: "default", status: "ACTIVE",
          podExecutionRoleArn: "arn:role/fargate-role",
          subnets: ["sub-1", "sub-2"],
          selectors: [
            { namespace: "kube-system", labels: { "eks.amazonaws.com/compute-type": "fargate" } },
            { namespace: "default" },
          ],
        },
      });

    const result = await eksFargateProfilesHandler({ cluster: "prod" }, ctx);
    expect(result.content).toContain("default");
    expect(result.content).toContain("kube-system");
    expect(result.hints.length).toBeGreaterThan(0);
  });

  it("throws on missing cluster", async () => {
    const ctx = makeCtx();
    await expect(eksFargateProfilesHandler({}, ctx)).rejects.toThrow();
  });

  it("throws noDataError when no profiles", async () => {
    const ctx = makeCtx();
    ctx.provider.eks.send.mockResolvedValueOnce({ fargateProfileNames: [] });

    await expect(eksFargateProfilesHandler({ cluster: "prod" }, ctx)).rejects.toThrow("No data found");
  });
});
