import { describe, it, expect, vi, afterEach } from "vitest";
import { dbInstanceListHandler } from "./handler.js";

vi.mock("@aws-sdk/client-rds", () => ({
  RDSClient: vi.fn(function() {}),
  DescribeDBInstancesCommand: vi.fn(function() {}),
}));

function makeCtx() {
  return { provider: { send: vi.fn() }, user: { id: "test", tier: "enterprise" } } as any;
}

describe("dbInstanceListHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns instance list with engine distribution", async () => {
    const ctx = makeCtx();
    ctx.provider.send.mockResolvedValueOnce({
      DBInstances: [
        { DBInstanceIdentifier: "prod-db", Engine: "postgres", EngineVersion: "15.4", DBInstanceClass: "db.r6g.large", DBInstanceStatus: "available", MultiAZ: true, AllocatedStorage: 100, Endpoint: { Address: "prod-db.xxx.us-east-1.rds.amazonaws.com" } },
        { DBInstanceIdentifier: "dev-db", Engine: "mysql", EngineVersion: "8.0.35", DBInstanceClass: "db.t3.medium", DBInstanceStatus: "available", MultiAZ: false, AllocatedStorage: 20, Endpoint: { Address: "dev-db.xxx.us-east-1.rds.amazonaws.com" } },
      ],
    });

    const result = await dbInstanceListHandler({}, ctx);
    expect(result.content).toContain("prod-db");
    expect(result.content).toContain("postgres: 1");
    expect(result.content).toContain("mysql: 1");
    expect(result.hints.length).toBeGreaterThan(0);
  });

  it("throws noDataError when no instances", async () => {
    const ctx = makeCtx();
    ctx.provider.send.mockResolvedValueOnce({ DBInstances: [] });
    await expect(dbInstanceListHandler({}, ctx)).rejects.toThrow("No data found");
  });

  it("filters by engine", async () => {
    const ctx = makeCtx();
    ctx.provider.send.mockResolvedValueOnce({
      DBInstances: [
        { DBInstanceIdentifier: "pg-db", Engine: "postgres", EngineVersion: "15.4", DBInstanceClass: "db.r6g.large", DBInstanceStatus: "available", MultiAZ: false, AllocatedStorage: 50, Endpoint: { Address: "pg.rds.amazonaws.com" } },
        { DBInstanceIdentifier: "my-db", Engine: "mysql", EngineVersion: "8.0", DBInstanceClass: "db.t3.medium", DBInstanceStatus: "available", MultiAZ: false, AllocatedStorage: 20, Endpoint: { Address: "my.rds.amazonaws.com" } },
      ],
    });

    const result = await dbInstanceListHandler({ engine_filter: "postgres" }, ctx);
    expect(result.content).toContain("pg-db");
    expect(result.content).not.toContain("my-db");
  });
});
