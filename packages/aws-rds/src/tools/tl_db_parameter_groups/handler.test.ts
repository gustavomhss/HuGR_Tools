import { describe, it, expect, vi, afterEach } from "vitest";
import { dbParameterGroupsHandler } from "./handler.js";

vi.mock("@aws-sdk/client-rds", () => ({
  RDSClient: vi.fn(function() {}),
  DescribeDBParameterGroupsCommand: vi.fn(function() {}),
}));

function makeCtx() {
  return { provider: { rds: { send: vi.fn() } }, user: { id: "test", tier: "enterprise" } } as any;
}

describe("dbParameterGroupsHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns parameter groups with family distribution", async () => {
    const ctx = makeCtx();
    ctx.provider.rds.send.mockResolvedValueOnce({
      DBParameterGroups: [
        { DBParameterGroupName: "default.postgres15", DBParameterGroupFamily: "postgres15", Description: "Default parameter group for postgres15" },
        { DBParameterGroupName: "custom-pg15", DBParameterGroupFamily: "postgres15", Description: "Custom tuned for production" },
        { DBParameterGroupName: "default.mysql8.0", DBParameterGroupFamily: "mysql8.0", Description: "Default parameter group for mysql8.0" },
      ],
    });

    const result = await dbParameterGroupsHandler({}, ctx);
    expect(result.content).toContain("postgres15: 2");
    expect(result.content).toContain("mysql8.0: 1");
    expect(result.content).toContain("custom-pg15");
  });

  it("throws noDataError when no groups", async () => {
    const ctx = makeCtx();
    ctx.provider.rds.send.mockResolvedValueOnce({ DBParameterGroups: [] });
    await expect(dbParameterGroupsHandler({}, ctx)).rejects.toThrow("No data found");
  });
});
