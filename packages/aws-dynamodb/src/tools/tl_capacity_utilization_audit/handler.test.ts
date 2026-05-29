import { describe, it, expect, vi, afterEach } from "vitest";
import { capacityUtilizationAuditHandler } from "./handler.js";

vi.mock("@aws-sdk/client-dynamodb", () => ({
  DynamoDBClient: vi.fn(function () {}),
  ListTablesCommand: vi.fn(function () {}),
  DescribeTableCommand: vi.fn(function () {}),
}));

function makeCtx() {
  return {
    provider: { dynamodb: { send: vi.fn() } },
    user: { id: "test", tier: "enterprise" },
  } as any;
}

describe("capacityUtilizationAuditHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns capacity audit for a table", async () => {
    const ctx = makeCtx();
    ctx.provider.dynamodb.send.mockResolvedValueOnce({
      Table: {
        TableName: "users", BillingModeSummary: { BillingMode: "PAY_PER_REQUEST" },
        ProvisionedThroughput: { ReadCapacityUnits: 0, WriteCapacityUnits: 0 },
        GlobalSecondaryIndexes: [],
      },
    });

    const result = await capacityUtilizationAuditHandler({ table_name: "users" }, ctx);

    expect(result.content).toContain("users");
    expect(result.content).toContain("PAY_PER_REQUEST");
  });

  it("audits all tables when none specified", async () => {
    const ctx = makeCtx();
    ctx.provider.dynamodb.send
      .mockResolvedValueOnce({ TableNames: ["t1"] })
      .mockResolvedValueOnce({
        Table: {
          TableName: "t1", BillingModeSummary: { BillingMode: "PROVISIONED" },
          ProvisionedThroughput: { ReadCapacityUnits: 5, WriteCapacityUnits: 5 },
          GlobalSecondaryIndexes: [],
        },
      });

    const result = await capacityUtilizationAuditHandler({}, ctx);

    expect(result.content).toContain("t1");
    expect(result.content).toContain("PROVISIONED");
  });
});
