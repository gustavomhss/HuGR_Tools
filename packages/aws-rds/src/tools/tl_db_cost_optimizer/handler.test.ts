import { describe, it, expect, vi, afterEach } from "vitest";
import { dbCostOptimizerHandler } from "./handler.js";

vi.mock("@aws-sdk/client-rds", () => ({
  RDSClient: vi.fn(function() {}),
  DescribeDBInstancesCommand: vi.fn(function() {}),
  DescribeReservedDBInstancesCommand: vi.fn(function() {}),
}));

function makeCtx() {
  return { provider: { rds: { send: vi.fn() } }, user: { id: "test", tier: "enterprise" } } as any;
}

describe("dbCostOptimizerHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns cost recommendations", async () => {
    const ctx = makeCtx();
    ctx.provider.rds.send
      .mockResolvedValueOnce({
        DBInstances: [
          { DBInstanceIdentifier: "prod-db", DBInstanceClass: "db.r5.large", AllocatedStorage: 100, StorageType: "gp2", MultiAZ: true },
          { DBInstanceIdentifier: "dev-db", DBInstanceClass: "db.t3.micro", AllocatedStorage: 20, StorageType: "gp3", MultiAZ: false },
        ],
      })
      .mockResolvedValueOnce({ ReservedDBInstances: [] });

    const result = await dbCostOptimizerHandler({}, ctx);
    expect(result.content).toContain("Recommendations");
    expect(result.content).toContain("Graviton");
    expect(result.content).toContain("gp2");
    expect(result.hints.length).toBeGreaterThan(0);
  });

  it("shows reserved instance gaps", async () => {
    const ctx = makeCtx();
    ctx.provider.rds.send
      .mockResolvedValueOnce({
        DBInstances: [
          { DBInstanceIdentifier: "db-1", DBInstanceClass: "db.r6g.large", AllocatedStorage: 50, StorageType: "gp3" },
          { DBInstanceIdentifier: "db-2", DBInstanceClass: "db.r6g.large", AllocatedStorage: 50, StorageType: "gp3" },
        ],
      })
      .mockResolvedValueOnce({
        ReservedDBInstances: [
          { DBInstanceClass: "db.r6g.large", State: "active", DBInstanceCount: 1 },
        ],
      });

    const result = await dbCostOptimizerHandler({}, ctx);
    expect(result.content).toContain("Reserved Instance Gaps");
    expect(result.content).toContain("1 on-demand");
  });

  it("throws noDataError when no instances", async () => {
    const ctx = makeCtx();
    ctx.provider.rds.send.mockResolvedValueOnce({ DBInstances: [] }).mockResolvedValueOnce({ ReservedDBInstances: [] });
    await expect(dbCostOptimizerHandler({}, ctx)).rejects.toThrow("No data found");
  });
});
