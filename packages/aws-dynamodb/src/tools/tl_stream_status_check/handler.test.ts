import { describe, it, expect, vi, afterEach } from "vitest";
import { streamStatusCheckHandler } from "./handler.js";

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

describe("streamStatusCheckHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("checks stream status for a specific table", async () => {
    const ctx = makeCtx();
    ctx.provider.dynamodb.send.mockResolvedValueOnce({
      Table: {
        TableName: "orders",
        StreamSpecification: { StreamEnabled: true, StreamViewType: "NEW_AND_OLD_IMAGES" },
        LatestStreamArn: "arn:aws:dynamodb:us-east-1:123:table/orders/stream/2026",
      },
    });

    const result = await streamStatusCheckHandler({ table_name: "orders" }, ctx);

    expect(result.content).toContain("orders");
    expect(result.content).toContain("YES");
    expect(result.content).toContain("NEW_AND_OLD_IMAGES");
  });

  it("lists all tables stream status", async () => {
    const ctx = makeCtx();
    ctx.provider.dynamodb.send
      .mockResolvedValueOnce({ TableNames: ["t1"] })
      .mockResolvedValueOnce({
        Table: { TableName: "t1", StreamSpecification: { StreamEnabled: false } },
      });

    const result = await streamStatusCheckHandler({}, ctx);

    expect(result.content).toContain("t1");
    expect(result.content).toContain("NO");
  });
});
