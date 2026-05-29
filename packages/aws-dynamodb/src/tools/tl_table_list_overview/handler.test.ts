import { describe, it, expect, vi, afterEach } from "vitest";
import { tableListOverviewHandler } from "./handler.js";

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

describe("tableListOverviewHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns formatted table list for happy path", async () => {
    const ctx = makeCtx();
    ctx.provider.dynamodb.send
      .mockResolvedValueOnce({ TableNames: ["users", "orders"] })
      .mockResolvedValueOnce({
        Table: {
          TableName: "users", TableStatus: "ACTIVE", ItemCount: 1000,
          TableSizeBytes: 51200, BillingModeSummary: { BillingMode: "PAY_PER_REQUEST" },
          TableClassSummary: { TableClass: "STANDARD" },
        },
      })
      .mockResolvedValueOnce({
        Table: {
          TableName: "orders", TableStatus: "ACTIVE", ItemCount: 5000,
          TableSizeBytes: 204800, BillingModeSummary: { BillingMode: "PROVISIONED" },
          TableClassSummary: { TableClass: "STANDARD" },
        },
      });

    const result = await tableListOverviewHandler({}, ctx);

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("users");
    expect(result.content).toContain("orders");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.length).toBeGreaterThan(0);
  });

  it("throws noDataError when no tables exist", async () => {
    const ctx = makeCtx();
    ctx.provider.dynamodb.send.mockResolvedValueOnce({ TableNames: [] });

    await expect(tableListOverviewHandler({}, ctx)).rejects.toThrow("No data found");
  });

  it("paginates across multiple pages and aggregates all tables (F5 fix)", async () => {
    const ctx = makeCtx();
    ctx.provider.dynamodb.send
      .mockResolvedValueOnce({ TableNames: ["table-page1"], LastEvaluatedTableName: "table-page1" })
      .mockResolvedValueOnce({ TableNames: ["table-page2"], LastEvaluatedTableName: undefined })
      .mockResolvedValueOnce({ Table: { TableName: "table-page1", TableStatus: "ACTIVE", ItemCount: 100, TableSizeBytes: 1024, BillingModeSummary: { BillingMode: "PAY_PER_REQUEST" }, TableClassSummary: { TableClass: "STANDARD" } } })
      .mockResolvedValueOnce({ Table: { TableName: "table-page2", TableStatus: "ACTIVE", ItemCount: 200, TableSizeBytes: 2048, BillingModeSummary: { BillingMode: "PROVISIONED" }, TableClassSummary: { TableClass: "STANDARD" } } });

    const result = await tableListOverviewHandler({}, ctx);
    expect(result.content).toContain("table-page1");
    expect(result.content).toContain("table-page2");
    expect(result.content).toContain("DynamoDB Tables (2)");
    // 2 list calls + 2 describe calls
    expect(ctx.provider.dynamodb.send).toHaveBeenCalledTimes(4);
  });
});
