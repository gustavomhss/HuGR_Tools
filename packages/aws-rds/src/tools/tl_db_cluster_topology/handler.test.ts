import { describe, it, expect, vi, afterEach } from "vitest";
import { dbClusterTopologyHandler } from "./handler.js";

vi.mock("@aws-sdk/client-rds", () => ({
  RDSClient: vi.fn(function() {}),
  DescribeDBClustersCommand: vi.fn(function() {}),
  DescribeDBInstancesCommand: vi.fn(function() {}),
}));

function makeCtx() {
  return { provider: { rds: { send: vi.fn() } }, user: { id: "test", tier: "enterprise" } } as any;
}

describe("dbClusterTopologyHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns cluster topology with members", async () => {
    const ctx = makeCtx();
    ctx.provider.rds.send
      .mockResolvedValueOnce({
        DBClusters: [{
          DBClusterIdentifier: "prod-cluster", Engine: "aurora-postgresql", EngineVersion: "15.4",
          Status: "available", MultiAZ: true, StorageEncrypted: true, BackupRetentionPeriod: 14,
          Endpoint: "prod-cluster.cluster-xxx.us-east-1.rds.amazonaws.com",
          ReaderEndpoint: "prod-cluster.cluster-ro-xxx.us-east-1.rds.amazonaws.com",
          DBClusterMembers: [
            { DBInstanceIdentifier: "prod-cluster-1", IsClusterWriter: true },
            { DBInstanceIdentifier: "prod-cluster-2", IsClusterWriter: false },
          ],
        }],
      })
      .mockResolvedValueOnce({
        DBInstances: [
          { DBInstanceIdentifier: "prod-cluster-1", DBInstanceClass: "db.r6g.xlarge", DBInstanceStatus: "available", AvailabilityZone: "us-east-1a" },
          { DBInstanceIdentifier: "prod-cluster-2", DBInstanceClass: "db.r6g.large", DBInstanceStatus: "available", AvailabilityZone: "us-east-1b" },
        ],
      });

    const result = await dbClusterTopologyHandler({}, ctx);
    expect(result.content).toContain("prod-cluster");
    expect(result.content).toContain("WRITER");
    expect(result.content).toContain("READER");
    expect(result.content).toContain("aurora-postgresql");
  });

  it("throws noDataError when no clusters found", async () => {
    const ctx = makeCtx();
    ctx.provider.rds.send.mockResolvedValueOnce({ DBClusters: [] }).mockResolvedValueOnce({ DBInstances: [] });
    await expect(dbClusterTopologyHandler({}, ctx)).rejects.toThrow("No data found");
  });

  it("handles specific cluster lookup that fails", async () => {
    const ctx = makeCtx();
    const err = new Error("Cluster not found");
    err.name = "DBClusterNotFoundFault";
    ctx.provider.rds.send.mockRejectedValueOnce(err);
    await expect(dbClusterTopologyHandler({ cluster_id: "no-such" }, ctx)).rejects.toThrow("No data found");
  });
});
