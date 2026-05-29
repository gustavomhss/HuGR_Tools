import { describe, it, expect, vi, afterEach } from "vitest";
import { tableScalingReviewHandler } from "./handler.js";

vi.mock("@aws-sdk/client-dynamodb", () => ({
  DynamoDBClient: vi.fn(function () {}),
  DescribeTableCommand: vi.fn(function () {}),
}));

function makeCtx() {
  return {
    provider: { dynamodb: { send: vi.fn() } },
    user: { id: "test", tier: "enterprise" },
  } as any;
}

describe("tableScalingReviewHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("reviews on-demand table scaling", async () => {
    const ctx = makeCtx();
    ctx.provider.dynamodb.send.mockResolvedValueOnce({
      Table: {
        TableName: "users", BillingModeSummary: { BillingMode: "PAY_PER_REQUEST" },
        ProvisionedThroughput: { ReadCapacityUnits: 0, WriteCapacityUnits: 0 },
        GlobalSecondaryIndexes: [],
      },
    });

    const result = await tableScalingReviewHandler({ table_name: "users" }, ctx);

    expect(result.content).toContain("On-Demand");
    expect(result.content).toContain("auto-scales");
  });

  it("reviews provisioned table scaling", async () => {
    const ctx = makeCtx();
    ctx.provider.dynamodb.send.mockResolvedValueOnce({
      Table: {
        TableName: "orders", BillingModeSummary: { BillingMode: "PROVISIONED" },
        ProvisionedThroughput: { ReadCapacityUnits: 100, WriteCapacityUnits: 50 },
        GlobalSecondaryIndexes: [{
          IndexName: "idx1",
          ProvisionedThroughput: { ReadCapacityUnits: 50, WriteCapacityUnits: 25 },
        }],
      },
    });

    const result = await tableScalingReviewHandler({ table_name: "orders" }, ctx);

    expect(result.content).toContain("Provisioned Capacity");
    expect(result.content).toContain("idx1");
  });

  it("throws on missing table_name", async () => {
    const ctx = makeCtx();
    await expect(tableScalingReviewHandler({}, ctx)).rejects.toThrow();
  });
});
