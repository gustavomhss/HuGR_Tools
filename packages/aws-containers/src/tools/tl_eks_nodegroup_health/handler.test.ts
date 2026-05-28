import { describe, it, expect, vi, afterEach } from "vitest";
import { eksNodegroupHealthHandler } from "./handler.js";

vi.mock("@aws-sdk/client-eks", () => ({
  EKSClient: vi.fn(function() {}),
  ListNodegroupsCommand: vi.fn(function() {}),
  DescribeNodegroupCommand: vi.fn(function() {}),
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

describe("eksNodegroupHealthHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns nodegroup health overview", async () => {
    const ctx = makeCtx();
    ctx.provider.eks.send
      .mockResolvedValueOnce({ nodegroups: ["workers"] })
      .mockResolvedValueOnce({
        nodegroup: {
          nodegroupName: "workers", status: "ACTIVE", amiType: "AL2_x86_64",
          instanceTypes: ["t3.large"], capacityType: "ON_DEMAND",
          scalingConfig: { desiredSize: 3, minSize: 1, maxSize: 10 },
          health: { issues: [] },
          updateConfig: { maxUnavailable: 1 },
        },
      });

    const result = await eksNodegroupHealthHandler({ cluster: "prod" }, ctx);
    expect(result.content).toContain("workers");
    expect(result.content).toContain("t3.large");
    expect(result.content).toContain("3/10");
    expect(result.hints.length).toBeGreaterThan(0);
  });

  it("throws on missing cluster", async () => {
    const ctx = makeCtx();
    await expect(eksNodegroupHealthHandler({}, ctx)).rejects.toThrow();
  });

  it("throws noDataError when no nodegroups", async () => {
    const ctx = makeCtx();
    ctx.provider.eks.send.mockResolvedValueOnce({ nodegroups: [] });

    await expect(eksNodegroupHealthHandler({ cluster: "prod" }, ctx)).rejects.toThrow("No data found");
  });

  it("warns about health issues", async () => {
    const ctx = makeCtx();
    ctx.provider.eks.send
      .mockResolvedValueOnce({ nodegroups: ["sick"] })
      .mockResolvedValueOnce({
        nodegroup: {
          nodegroupName: "sick", status: "DEGRADED", amiType: "AL2_x86_64",
          instanceTypes: ["t3.medium"], capacityType: "ON_DEMAND",
          scalingConfig: { desiredSize: 2, minSize: 2, maxSize: 2 },
          health: { issues: [{ code: "Ec2SubnetInvalidConfiguration", message: "Subnet not found" }] },
        },
      });

    const result = await eksNodegroupHealthHandler({ cluster: "prod" }, ctx);
    expect(result.content).toContain("Health Issues");
    expect(result.content).toContain("Subnet not found");
    expect(result.hints.some(h => h.includes("health issue"))).toBe(true);
    expect(result.hints.some(h => h.includes("max capacity"))).toBe(true);
  });
});
