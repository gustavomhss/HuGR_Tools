import { describe, it, expect, vi, afterEach } from "vitest";
import { dbSecurityAuditHandler } from "./handler.js";

vi.mock("@aws-sdk/client-rds", () => ({
  RDSClient: vi.fn(function() {}),
  DescribeDBInstancesCommand: vi.fn(function() {}),
  DescribeDBSubnetGroupsCommand: vi.fn(function() {}),
}));

function makeCtx() {
  return { provider: { rds: { send: vi.fn() } }, user: { id: "test", tier: "enterprise" } } as any;
}

describe("dbSecurityAuditHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns security audit with findings", async () => {
    const ctx = makeCtx();
    ctx.provider.rds.send
      .mockResolvedValueOnce({
        DBInstances: [
          {
            DBInstanceIdentifier: "secure-db", Engine: "postgres", StorageEncrypted: true,
            PubliclyAccessible: false, DeletionProtection: true, IAMDatabaseAuthenticationEnabled: true,
            AutoMinorVersionUpgrade: true, BackupRetentionPeriod: 14, MultiAZ: true,
            CACertificateIdentifier: "rds-ca-rsa2048-g1", PerformanceInsightsEnabled: true, MonitoringInterval: 60,
          },
          {
            DBInstanceIdentifier: "insecure-db", Engine: "mysql", StorageEncrypted: false,
            PubliclyAccessible: true, DeletionProtection: false, IAMDatabaseAuthenticationEnabled: false,
            AutoMinorVersionUpgrade: false, BackupRetentionPeriod: 1, MultiAZ: false,
            CACertificateIdentifier: "rds-ca-2019", PerformanceInsightsEnabled: false, MonitoringInterval: 0,
          },
        ],
      })
      .mockResolvedValueOnce({ DBSubnetGroups: [] });

    const result = await dbSecurityAuditHandler({}, ctx);
    expect(result.content).toContain("CRITICAL");
    expect(result.content).toContain("Publicly accessible");
    expect(result.content).toContain("Encrypted: 1/2");
    expect(result.hints.length).toBeGreaterThan(0);
  });

  it("reports clean when all instances secure", async () => {
    const ctx = makeCtx();
    ctx.provider.rds.send
      .mockResolvedValueOnce({
        DBInstances: [{
          DBInstanceIdentifier: "secure-db", StorageEncrypted: true,
          PubliclyAccessible: false, DeletionProtection: true, IAMDatabaseAuthenticationEnabled: true,
          AutoMinorVersionUpgrade: true, BackupRetentionPeriod: 14, MultiAZ: true,
          CACertificateIdentifier: "rds-ca-rsa2048-g1", PerformanceInsightsEnabled: true, MonitoringInterval: 60,
        }],
      })
      .mockResolvedValueOnce({ DBSubnetGroups: [] });

    const result = await dbSecurityAuditHandler({}, ctx);
    expect(result.content).toContain("No security findings");
  });

  it("throws noDataError when no instances", async () => {
    const ctx = makeCtx();
    ctx.provider.rds.send.mockResolvedValueOnce({ DBInstances: [] }).mockResolvedValueOnce({ DBSubnetGroups: [] });
    await expect(dbSecurityAuditHandler({}, ctx)).rejects.toThrow("No data found");
  });
});
