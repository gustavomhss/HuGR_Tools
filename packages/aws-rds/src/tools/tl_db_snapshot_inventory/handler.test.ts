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

  it("paginates DescribeDBSnapshots via Marker and emits truncation hint when cap hit", async () => {
    const ctx = makeCtx();
    const snap = { DBSnapshotIdentifier: "snap-pg", DBInstanceIdentifier: "db-1", Engine: "postgres", Status: "available", SnapshotType: "automated", Encrypted: true, AllocatedStorage: 50, SnapshotCreateTime: new Date("2026-01-01") };
    // 10 pages of DescribeDBSnapshots all returning Marker
    for (let i = 0; i < 10; i++) {
      ctx.provider.rds.send.mockResolvedValueOnce({ DBSnapshots: [snap], Marker: "next-page" });
    }
    // DescribeDBClusterSnapshots page with no marker
    ctx.provider.rds.send.mockResolvedValueOnce({ DBClusterSnapshots: [] });

    const result = await dbSnapshotInventoryHandler({}, ctx);
    expect(ctx.provider.rds.send).toHaveBeenCalledTimes(11);
    expect(result.hints.some(h => h.includes("truncated"))).toBe(true);
  });

  it("accepts cursor input and emits nextCursor for the primary DB instance snapshot stream", async () => {
    const ctx = makeCtx();
    const snap = { DBSnapshotIdentifier: "snap-cur", DBInstanceIdentifier: "db-cur", Engine: "mysql", Status: "available", SnapshotType: "manual", Encrypted: false, AllocatedStorage: 20, SnapshotCreateTime: new Date("2026-02-01") };
    // Encode a cursor that only has a DB marker (simulating a previous DB-only truncation)
    const inputCursor = Buffer.from(JSON.stringify({ db: "cursor-page-1" })).toString("base64");
    // All 10 pages return Marker to trigger truncation
    for (let i = 0; i < 10; i++) {
      ctx.provider.rds.send.mockResolvedValueOnce({ DBSnapshots: [snap], Marker: "cursor-next" });
    }
    // Cluster snapshots stream (independent)
    ctx.provider.rds.send.mockResolvedValueOnce({ DBClusterSnapshots: [] });

    const result = await dbSnapshotInventoryHandler({ cursor: inputCursor }, ctx);
    // 10 DescribeDBSnapshots pages + 1 DescribeDBClusterSnapshots call
    expect(ctx.provider.rds.send).toHaveBeenCalledTimes(11);
    expect(result.pagination?.hasMore).toBe(true);
    // nextCursor is now base64-encoded JSON with only db marker (cluster completed)
    const decoded = JSON.parse(Buffer.from(result.pagination!.nextCursor!, "base64").toString("utf-8"));
    expect(decoded.db).toBe("cursor-next");
    expect(decoded.cluster).toBeUndefined();
    expect(result.hints.some(h => h.includes("cursor"))).toBe(true);
    // Dual-stream limitation documented in hints
    expect(result.hints.some(h => h.includes("cursor applies to DB instance snapshots only"))).toBe(true);
  });

  it("when only cluster stream is truncated, cursor encodes only cluster marker; db marker absent", async () => {
    const ctx = makeCtx();
    const snap = { DBSnapshotIdentifier: "snap-c", DBInstanceIdentifier: "db-c", Engine: "postgres", Status: "available", SnapshotType: "automated", Encrypted: true, AllocatedStorage: 50, SnapshotCreateTime: new Date("2026-01-01") };
    // DB instance snapshots complete in one page (no Marker)
    ctx.provider.rds.send.mockResolvedValueOnce({ DBSnapshots: [snap] });
    // Cluster snapshots hit cap: 10 pages all returning Marker
    const csnap = { DBClusterSnapshotIdentifier: "csnap-trunc", DBClusterIdentifier: "cluster-1", Engine: "aurora-postgresql", Status: "available", SnapshotType: "automated", StorageEncrypted: true };
    for (let i = 0; i < 10; i++) {
      ctx.provider.rds.send.mockResolvedValueOnce({ DBClusterSnapshots: [csnap], Marker: "cluster-marker-next" });
    }

    const result = await dbSnapshotInventoryHandler({}, ctx);
    expect(result.pagination?.hasMore).toBe(true);
    // Cursor must be defined and encode ONLY the cluster marker — no "undefined" literal
    expect(result.pagination?.nextCursor).toBeDefined();
    expect(result.pagination?.nextCursor).not.toContain("undefined");
    const decoded = JSON.parse(Buffer.from(result.pagination!.nextCursor!, "base64").toString("utf-8"));
    expect(decoded.cluster).toBe("cluster-marker-next");
    expect(decoded.db).toBeUndefined();
  });

  it("HUGR_MAX_PAGES env overrides the default cap", async () => {
    const ctx = { ...makeCtx(), env: { HUGR_MAX_PAGES: "2" } };
    const snap = { DBSnapshotIdentifier: "snap-env", DBInstanceIdentifier: "db-env", Engine: "postgres", Status: "available", SnapshotType: "automated", Encrypted: true, AllocatedStorage: 50, SnapshotCreateTime: new Date("2026-01-01") };
    for (let i = 0; i < 2; i++) {
      ctx.provider.rds.send.mockResolvedValueOnce({ DBSnapshots: [snap], Marker: "more" });
    }
    ctx.provider.rds.send.mockResolvedValueOnce({ DBClusterSnapshots: [] });

    await dbSnapshotInventoryHandler({}, ctx);
    // 2 DescribeDBSnapshots pages + 1 DescribeDBClusterSnapshots + 1 more for cluster stream
    expect(ctx.provider.rds.send).toHaveBeenCalledTimes(3);
  });
});
