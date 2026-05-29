import { describe, it, expect, vi, afterEach } from "vitest";
import { tableHealthSnapshotHandler } from "./handler.js";

vi.mock("@aws-sdk/client-dynamodb", () => ({
  DynamoDBClient: vi.fn(function () {}),
  DescribeTableCommand: vi.fn(function () {}),
  DescribeTimeToLiveCommand: vi.fn(function () {}),
  DescribeContinuousBackupsCommand: vi.fn(function () {}),
  ListTagsOfResourceCommand: vi.fn(function () {}),
}));

function makeCtx() {
  return {
    provider: { dynamodb: { send: vi.fn() } },
    user: { id: "test", tier: "enterprise" },
  } as any;
}

describe("tableHealthSnapshotHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns formatted health snapshot for happy path", async () => {
    const ctx = makeCtx();
    ctx.provider.dynamodb.send
      .mockResolvedValueOnce({
        Table: {
          TableName: "users", TableStatus: "ACTIVE", ItemCount: 1000,
          TableSizeBytes: 51200, BillingModeSummary: { BillingMode: "PAY_PER_REQUEST" },
          TableClassSummary: { TableClass: "STANDARD" },
          KeySchema: [{ AttributeName: "id", KeyType: "HASH" }],
          GlobalSecondaryIndexes: [], LocalSecondaryIndexes: [],
          StreamSpecification: { StreamEnabled: false },
        },
      })
      .mockResolvedValueOnce({ TimeToLiveDescription: { TimeToLiveStatus: "ENABLED", AttributeName: "ttl" } })
      .mockResolvedValueOnce({ ContinuousBackupsDescription: { PointInTimeRecoveryDescription: { PointInTimeRecoveryStatus: "ENABLED" } } })
      .mockResolvedValueOnce({ Tags: [{ Key: "env", Value: "prod" }] });

    const result = await tableHealthSnapshotHandler({ table_name: "users" }, ctx);

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("users");
    expect(result.content).toContain("GOOD");
    expect(Array.isArray(result.hints)).toBe(true);
  });

  it("throws on missing table_name", async () => {
    const ctx = makeCtx();
    await expect(tableHealthSnapshotHandler({}, ctx)).rejects.toThrow();
  });

  it("throws noDataError when table not found", async () => {
    const ctx = makeCtx();
    const err = new Error("Table not found");
    err.name = "ResourceNotFoundException";
    ctx.provider.dynamodb.send.mockRejectedValueOnce(err);

    await expect(tableHealthSnapshotHandler({ table_name: "no-such" }, ctx))
      .rejects.toThrow("No data found");
  });
});
