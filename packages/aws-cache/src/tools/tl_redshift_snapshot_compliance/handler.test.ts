import { describe, it, expect, vi, afterEach } from "vitest";
import { redshiftSnapshotComplianceHandler } from "./handler.js";

vi.mock("@aws-sdk/client-redshift", () => ({
  RedshiftClient: vi.fn(function() {}),
  DescribeClusterSnapshotsCommand: vi.fn(function() {}),
}));

function makeCtx() {
  return { provider: { elasticache: { send: vi.fn() }, redshift: { send: vi.fn() } }, user: { id: "test", tier: "enterprise" } } as any;
}

describe("redshiftSnapshotComplianceHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns snapshot compliance overview", async () => {
    const ctx = makeCtx();
    ctx.provider.redshift.send.mockResolvedValueOnce({
      Snapshots: [
        { SnapshotIdentifier: "snap-1", ClusterIdentifier: "analytics-prod", SnapshotType: "automated", Status: "available", Encrypted: true, SnapshotCreateTime: new Date("2026-03-20"), TotalBackupSizeInMegaBytes: 51200 },
        { SnapshotIdentifier: "snap-2", ClusterIdentifier: "test-cluster", SnapshotType: "manual", Status: "available", Encrypted: false, SnapshotCreateTime: new Date("2026-03-15"), TotalBackupSizeInMegaBytes: 10240 },
      ],
    });
    const result = await redshiftSnapshotComplianceHandler({}, ctx);
    expect(result.content).toContain("Snapshot Compliance");
    expect(result.content).toContain("Encrypted: 1");
    expect(result.content).toContain("Unencrypted: 1");
  });

  it("throws noDataError when no snapshots", async () => {
    const ctx = makeCtx();
    ctx.provider.redshift.send.mockResolvedValueOnce({ Snapshots: [] });
    await expect(redshiftSnapshotComplianceHandler({}, ctx)).rejects.toThrow("No data found");
  });

  it("throws when redshift API rejects with error", async () => {
    const ctx = makeCtx();
    ctx.provider.redshift.send.mockRejectedValueOnce(new Error("ElastiCache error"));
    await expect(redshiftSnapshotComplianceHandler({}, ctx)).rejects.toThrow();
  });
});
