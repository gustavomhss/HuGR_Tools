import { describe, it, expect, vi, afterEach } from "vitest";
import { contributorInsightsAuditHandler } from "./handler.js";

vi.mock("@aws-sdk/client-dynamodb", () => ({
  DynamoDBClient: vi.fn(function () {}),
  DescribeTableCommand: vi.fn(function () {}),
  DescribeContributorInsightsCommand: vi.fn(function () {}),
}));

function makeCtx() {
  return {
    provider: { dynamodb: { send: vi.fn() } },
    user: { id: "test", tier: "enterprise" },
  } as any;
}

describe("contributorInsightsAuditHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("audits contributor insights for table and GSIs", async () => {
    const ctx = makeCtx();
    ctx.provider.dynamodb.send
      .mockResolvedValueOnce({
        Table: {
          TableName: "orders",
          GlobalSecondaryIndexes: [{ IndexName: "status-idx" }],
        },
      })
      .mockResolvedValueOnce({ ContributorInsightsStatus: "ENABLED" })
      .mockResolvedValueOnce({ ContributorInsightsStatus: "DISABLED" });

    const result = await contributorInsightsAuditHandler({ table_name: "orders" }, ctx);

    expect(result.content).toContain("orders");
    expect(result.content).toContain("ENABLED");
    expect(result.content).toContain("DISABLED");
  });

  it("throws on missing table_name", async () => {
    const ctx = makeCtx();
    await expect(contributorInsightsAuditHandler({}, ctx)).rejects.toThrow();
  });
});
