import { describe, it, expect, vi, afterEach } from "vitest";
import { redshiftClusterStatusHandler } from "./handler.js";

vi.mock("@aws-sdk/client-redshift", () => ({
  RedshiftClient: vi.fn(function() {}),
  DescribeClustersCommand: vi.fn(function() {}),
}));

function makeCtx() {
  return { provider: { elasticache: { send: vi.fn() }, redshift: { send: vi.fn() } }, user: { id: "test", tier: "enterprise" } } as any;
}

describe("redshiftClusterStatusHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns Redshift cluster status", async () => {
    const ctx = makeCtx();
    ctx.provider.redshift.send.mockResolvedValueOnce({
      Clusters: [
        { ClusterIdentifier: "analytics-prod", NodeType: "dc2.large", NumberOfNodes: 4, ClusterStatus: "available", DBName: "analytics", Encrypted: true, ClusterVersion: "1.0", VpcId: "vpc-abc123", PubliclyAccessible: false },
        { ClusterIdentifier: "test-cluster", NodeType: "dc2.large", NumberOfNodes: 1, ClusterStatus: "available", DBName: "test", Encrypted: false, ClusterVersion: "1.0", VpcId: "vpc-abc123", PubliclyAccessible: true },
      ],
    });
    const result = await redshiftClusterStatusHandler({}, ctx);
    expect(result.content).toContain("Redshift Cluster Status");
    expect(result.content).toContain("analytics-prod");
    expect(result.content).toContain("NOT encrypted");
    expect(result.content).toContain("Publicly accessible");
  });

  it("throws noDataError when no clusters", async () => {
    const ctx = makeCtx();
    ctx.provider.redshift.send.mockResolvedValueOnce({ Clusters: [] });
    await expect(redshiftClusterStatusHandler({}, ctx)).rejects.toThrow("No data found");
  });

  it("throws when redshift API rejects with error", async () => {
    const ctx = makeCtx();
    ctx.provider.redshift.send.mockRejectedValueOnce(new Error("ElastiCache error"));
    await expect(redshiftClusterStatusHandler({}, ctx)).rejects.toThrow();
  });
});
