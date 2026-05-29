import { describe, it, expect, vi, afterEach } from "vitest";
import { dbBackupComplianceHandler } from "./handler.js";

vi.mock("@aws-sdk/client-rds", () => ({
  RDSClient: vi.fn(function() {}),
  DescribeDBInstancesCommand: vi.fn(function() {}),
  DescribeDBSnapshotsCommand: vi.fn(function() {}),
  DescribeDBInstanceAutomatedBackupsCommand: vi.fn(function() {}),
}));

function makeCtx() {
  return { provider: { rds: { send: vi.fn() } }, user: { id: "test", tier: "enterprise" } } as any;
}

describe("dbBackupComplianceHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns compliance report with pass/fail", async () => {
    const ctx = makeCtx();
    ctx.provider.rds.send
      .mockResolvedValueOnce({
        DBInstances: [
          { DBInstanceIdentifier: "good-db", Engine: "postgres", BackupRetentionPeriod: 14, StorageEncrypted: true },
          { DBInstanceIdentifier: "bad-db", Engine: "mysql", BackupRetentionPeriod: 1, StorageEncrypted: false },
        ],
      })
      .mockResolvedValueOnce({ DBSnapshots: [] })
      .mockResolvedValueOnce({ DBInstanceAutomatedBackups: [] });

    const result = await dbBackupComplianceHandler({}, ctx);
    expect(result.content).toContain("PASS");
    expect(result.content).toContain("FAIL");
    expect(result.content).toContain("Compliant: 1/2");
  });

  it("flags critical when backup retention is 0", async () => {
    const ctx = makeCtx();
    ctx.provider.rds.send
      .mockResolvedValueOnce({
        DBInstances: [
          { DBInstanceIdentifier: "no-backup", Engine: "mysql", BackupRetentionPeriod: 0, StorageEncrypted: false },
        ],
      })
      .mockResolvedValueOnce({ DBSnapshots: [] })
      .mockResolvedValueOnce({ DBInstanceAutomatedBackups: [] });

    const result = await dbBackupComplianceHandler({}, ctx);
    expect(result.content).toContain("CRITICAL");
    expect(result.content).toContain("DISABLED");
  });

  it("throws noDataError when no instances", async () => {
    const ctx = makeCtx();
    ctx.provider.rds.send
      .mockResolvedValueOnce({ DBInstances: [] })
      .mockResolvedValueOnce({ DBSnapshots: [] })
      .mockResolvedValueOnce({ DBInstanceAutomatedBackups: [] });
    await expect(dbBackupComplianceHandler({}, ctx)).rejects.toThrow("No data found");
  });
});
