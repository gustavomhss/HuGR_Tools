import { describe, it, expect, vi, afterEach } from "vitest";
import { dbInstanceHealthHandler } from "./handler.js";

vi.mock("@aws-sdk/client-rds", () => ({
  RDSClient: vi.fn(function() {}),
  DescribeDBInstancesCommand: vi.fn(function() {}),
  DescribePendingMaintenanceActionsCommand: vi.fn(function() {}),
  DescribeEventsCommand: vi.fn(function() {}),
  DescribeDBInstanceAutomatedBackupsCommand: vi.fn(function() {}),
}));

function makeCtx() {
  return { provider: { rds: { send: vi.fn() } }, user: { id: "test", tier: "enterprise" } } as any;
}

describe("dbInstanceHealthHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns health snapshot for happy path", async () => {
    const ctx = makeCtx();
    ctx.provider.rds.send
      .mockResolvedValueOnce({
        DBInstances: [{
          DBInstanceIdentifier: "prod-db", Engine: "postgres", EngineVersion: "15.4",
          DBInstanceClass: "db.r6g.large", DBInstanceStatus: "available", MultiAZ: true,
          AllocatedStorage: 100, StorageType: "gp3", StorageEncrypted: true,
          AutoMinorVersionUpgrade: true, BackupRetentionPeriod: 14,
          Endpoint: { Address: "prod-db.xxx.rds.amazonaws.com", Port: 5432 },
          AvailabilityZone: "us-east-1a", DBSubnetGroup: { VpcId: "vpc-123" },
          CACertificateIdentifier: "rds-ca-rsa2048-g1",
        }],
      })
      .mockResolvedValueOnce({ PendingMaintenanceActions: [] })
      .mockResolvedValueOnce({ Events: [] })
      .mockResolvedValueOnce({ DBInstanceAutomatedBackups: [{ Status: "active", Region: "us-east-1", AllocatedStorage: 100 }] });

    const result = await dbInstanceHealthHandler({ db_instance_id: "prod-db" }, ctx);
    expect(result.content).toContain("prod-db");
    expect(result.content).toContain("postgres");
    expect(result.content).toContain("GOOD");
    expect(result.hints.length).toBeGreaterThan(0);
  });

  it("throws on missing db_instance_id", async () => {
    const ctx = makeCtx();
    await expect(dbInstanceHealthHandler({}, ctx)).rejects.toThrow();
  });

  it("throws noDataError when instance not found", async () => {
    const ctx = makeCtx();
    const err = new Error("DB instance not found");
    err.name = "DBInstanceNotFoundFault";
    ctx.provider.rds.send.mockRejectedValueOnce(err);
    await expect(dbInstanceHealthHandler({ db_instance_id: "no-such" }, ctx)).rejects.toThrow("No data found");
  });

  it("shows health concerns for unencrypted single-AZ instance", async () => {
    const ctx = makeCtx();
    ctx.provider.rds.send
      .mockResolvedValueOnce({
        DBInstances: [{
          DBInstanceIdentifier: "dev-db", Engine: "mysql", EngineVersion: "8.0",
          DBInstanceClass: "db.t3.micro", DBInstanceStatus: "available", MultiAZ: false,
          AllocatedStorage: 20, StorageType: "gp2", StorageEncrypted: false,
          AutoMinorVersionUpgrade: false, BackupRetentionPeriod: 1,
          Endpoint: { Address: "dev-db.xxx.rds.amazonaws.com", Port: 3306 },
          AvailabilityZone: "us-east-1a", DBSubnetGroup: { VpcId: "vpc-456" },
          CACertificateIdentifier: "rds-ca-2019",
        }],
      })
      .mockResolvedValueOnce({ PendingMaintenanceActions: [] })
      .mockResolvedValueOnce({ Events: [] })
      .mockResolvedValueOnce({ DBInstanceAutomatedBackups: [] });

    const result = await dbInstanceHealthHandler({ db_instance_id: "dev-db" }, ctx);
    expect(result.content).toContain("CRITICAL");
    expect(result.content).toContain("Single-AZ");
    expect(result.content).toContain("NOT encrypted");
  });
});
