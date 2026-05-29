import { describe, it, expect, vi, afterEach } from "vitest";
import { dbSnapshotInventoryHandler } from "./handler.js";

vi.mock("@aws-sdk/client-rds", () => ({
  RDSClient: vi.fn(function() {}),
  DescribeDBSnapshotsCommand: vi.fn(function() {}),
  DescribeDBClusterSnapshotsCommand: vi.fn(function() {}),
}));

function makeCtx() {
  return { provider: { rds: { send: vi.fn() } }, user: { id: "test", tier: "enterprise" } } as any;
}

describe("dbSnapshotInventoryHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns snapshot inventory with both types", async () => {
    const ctx = makeCtx();
    ctx.provider.rds.send
      .mockResolvedValueOnce({
        DBSnapshots: [
          { DBSnapshotIdentifier: "snap-1", DBInstanceIdentifier: "prod-db", Engine: "postgres", Status: "available", SnapshotType: "automated", Encrypted: true, AllocatedStorage: 100, SnapshotCreateTime: new Date("2026-01-15") },
        ],
      })
      .mockResolvedValueOnce({
        DBClusterSnapshots: [
          { DBClusterSnapshotIdentifier: "cluster-snap-1", DBClusterIdentifier: "prod-cluster", Engine: "aurora-postgresql", Status: "available", SnapshotType: "automated", StorageEncrypted: true },
        ],
      });

    const result = await dbSnapshotInventoryHandler({}, ctx);
    expect(result.content).toContain("snap-1");
    expect(result.content).toContain("cluster-snap-1");
    expect(result.hints.length).toBeGreaterThan(0);
  });

  it("throws noDataError when no snapshots", async () => {
    const ctx = makeCtx();
    ctx.provider.rds.send
      .mockResolvedValueOnce({ DBSnapshots: [] })
      .mockResolvedValueOnce({ DBClusterSnapshots: [] });
    await expect(dbSnapshotInventoryHandler({}, ctx)).rejects.toThrow("No data found");
  });
});
