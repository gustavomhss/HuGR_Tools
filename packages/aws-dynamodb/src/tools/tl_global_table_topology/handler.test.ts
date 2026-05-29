import { describe, it, expect, vi, afterEach } from "vitest";
import { globalTableTopologyHandler } from "./handler.js";

vi.mock("@aws-sdk/client-dynamodb", () => ({
  DynamoDBClient: vi.fn(function () {}),
  ListGlobalTablesCommand: vi.fn(function () {}),
  DescribeGlobalTableCommand: vi.fn(function () {}),
}));

function makeCtx() {
  return {
    provider: { dynamodb: { send: vi.fn() } },
    user: { id: "test", tier: "enterprise" },
  } as any;
}

describe("globalTableTopologyHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns topology for a specific global table", async () => {
    const ctx = makeCtx();
    ctx.provider.dynamodb.send.mockResolvedValueOnce({
      GlobalTableDescription: {
        GlobalTableName: "my-global",
        GlobalTableStatus: "ACTIVE",
        ReplicationGroup: [
          { RegionName: "us-east-1", ReplicaStatus: "ACTIVE" },
          { RegionName: "eu-west-1", ReplicaStatus: "ACTIVE" },
        ],
      },
    });

    const result = await globalTableTopologyHandler({ table_name: "my-global" }, ctx);

    expect(result.content).toContain("my-global");
    expect(result.content).toContain("us-east-1");
    expect(result.content).toContain("eu-west-1");
  });

  it("lists all global tables when no name provided", async () => {
    const ctx = makeCtx();
    ctx.provider.dynamodb.send.mockResolvedValueOnce({
      GlobalTables: [
        { GlobalTableName: "gt1", ReplicationGroup: [{ RegionName: "us-east-1" }] },
      ],
    });

    const result = await globalTableTopologyHandler({}, ctx);

    expect(result.content).toContain("gt1");
  });

  it("throws noDataError when no global tables exist", async () => {
    const ctx = makeCtx();
    ctx.provider.dynamodb.send.mockResolvedValueOnce({ GlobalTables: [] });

    await expect(globalTableTopologyHandler({}, ctx)).rejects.toThrow("No data found");
  });
});
