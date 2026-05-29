import { describe, it, expect, vi, afterEach } from "vitest";
import { tableCostOptimizerHandler } from "./handler.js";

vi.mock("@aws-sdk/client-dynamodb", () => ({
  DynamoDBClient: vi.fn(function () {}),
  DescribeTableCommand: vi.fn(function () {}),
  DescribeTimeToLiveCommand: vi.fn(function () {}),
}));

function makeCtx() {
  return {
    provider: { dynamodb: { send: vi.fn() } },
    user: { id: "test", tier: "enterprise" },
  } as any;
}

describe("tableCostOptimizerHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns cost recommendations for provisioned table", async () => {
    const ctx = makeCtx();
    ctx.provider.dynamodb.send
      .mockResolvedValueOnce({
        Table: {
          TableName: "users", BillingModeSummary: { BillingMode: "PROVISIONED" },
          ProvisionedThroughput: { ReadCapacityUnits: 5, WriteCapacityUnits: 5 },
          GlobalSecondaryIndexes: [], ItemCount: 100, TableSizeBytes: 5120,
          TableClassSummary: { TableClass: "STANDARD" },
        },
      })
      .mockResolvedValueOnce({ TimeToLiveDescription: { TimeToLiveStatus: "DISABLED" } });

    const result = await tableCostOptimizerHandler({ table_name: "users" }, ctx);

    expect(result.content).toContain("PAY_PER_REQUEST");
    expect(result.content).toContain("Recommendations");
  });

  it("throws on missing table_name", async () => {
    const ctx = makeCtx();
    await expect(tableCostOptimizerHandler({}, ctx)).rejects.toThrow();
  });
});
