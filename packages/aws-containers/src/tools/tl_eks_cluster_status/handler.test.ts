import { describe, it, expect, vi, afterEach } from "vitest";
import { eksClusterStatusHandler } from "./handler.js";

vi.mock("@aws-sdk/client-eks", () => ({
  EKSClient: vi.fn(function() {}),
  DescribeClusterCommand: vi.fn(function() {}),
  ListNodegroupsCommand: vi.fn(function() {}),
  DescribeNodegroupCommand: vi.fn(function() {}),
  ListAddonsCommand: vi.fn(function() {}),
  DescribeAddonCommand: vi.fn(function() {}),
  ListUpdatesCommand: vi.fn(function() {}),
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

describe("eksClusterStatusHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns cluster status with nodegroups and addons", async () => {
    const ctx = makeCtx();
    ctx.provider.eks.send
      // DescribeCluster, ListNodegroups, ListAddons, ListUpdates
      .mockResolvedValueOnce({
        cluster: {
          name: "prod-eks", status: "ACTIVE", version: "1.29", platformVersion: "eks.8",
          endpoint: "https://ABCDE.gr7.us-east-1.eks.amazonaws.com",
          resourcesVpcConfig: {
            vpcId: "vpc-123", subnetIds: ["sub-1", "sub-2"], securityGroupIds: ["sg-1"],
            endpointPublicAccess: true, endpointPrivateAccess: true, publicAccessCidrs: ["10.0.0.0/8"],
          },
          encryptionConfig: [{ resources: ["secrets"], provider: { keyArn: "arn:kms:key-123" } }],
          logging: { clusterLogging: [{ types: ["api", "audit"], enabled: true }, { types: ["scheduler"], enabled: false }] },
        },
      })
      .mockResolvedValueOnce({ nodegroups: ["workers"] })
      .mockResolvedValueOnce({ addons: ["vpc-cni"] })
      .mockResolvedValueOnce({ updateIds: ["update-123"] })
      // DescribeNodegroup
      .mockResolvedValueOnce({
        nodegroup: {
          nodegroupName: "workers", status: "ACTIVE", amiType: "AL2_x86_64",
          instanceTypes: ["t3.medium"], scalingConfig: { desiredSize: 3, minSize: 1, maxSize: 5 },
          capacityType: "ON_DEMAND",
        },
      })
      // DescribeAddon
      .mockResolvedValueOnce({
        addon: { addonName: "vpc-cni", addonVersion: "v1.16.0", status: "ACTIVE" },
      });

    const result = await eksClusterStatusHandler({ cluster: "prod-eks" }, ctx);
    expect(result.content).toContain("prod-eks");
    expect(result.content).toContain("1.29");
    expect(result.content).toContain("workers");
    expect(result.content).toContain("vpc-cni");
    expect(result.content).toContain("api, audit");
    expect(result.hints.length).toBeGreaterThan(0);
  });

  it("throws on missing cluster", async () => {
    const ctx = makeCtx();
    await expect(eksClusterStatusHandler({}, ctx)).rejects.toThrow();
  });

  it("throws noDataError when cluster not found", async () => {
    const ctx = makeCtx();
    const err = new Error("Cluster not found");
    err.name = "ResourceNotFoundException";
    ctx.provider.eks.send.mockRejectedValueOnce(err);

    await expect(eksClusterStatusHandler({ cluster: "no-such" }, ctx)).rejects.toThrow("No data found");
  });

  it("warns about public access from 0.0.0.0/0", async () => {
    const ctx = makeCtx();
    ctx.provider.eks.send
      .mockResolvedValueOnce({
        cluster: {
          name: "open-cluster", status: "ACTIVE", version: "1.29", platformVersion: "eks.8",
          resourcesVpcConfig: {
            vpcId: "vpc-1", subnetIds: ["s1"], securityGroupIds: ["sg-1"],
            endpointPublicAccess: true, endpointPrivateAccess: false,
            publicAccessCidrs: ["0.0.0.0/0"],
          },
          logging: { clusterLogging: [] },
        },
      })
      .mockResolvedValueOnce({ nodegroups: [] })
      .mockResolvedValueOnce({ addons: [] })
      .mockResolvedValueOnce({ updateIds: [] });

    const result = await eksClusterStatusHandler({ cluster: "open-cluster" }, ctx);
    expect(result.hints.some(h => h.includes("publicly accessible"))).toBe(true);
    expect(result.hints.some(h => h.includes("logging"))).toBe(true);
  });
});
