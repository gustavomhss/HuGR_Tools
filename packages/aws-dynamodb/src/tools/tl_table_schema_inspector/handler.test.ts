import { describe, it, expect, vi, afterEach } from "vitest";
import { tableSchemaInspectorHandler } from "./handler.js";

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

describe("tableSchemaInspectorHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns schema details for table with GSIs", async () => {
    const ctx = makeCtx();
    ctx.provider.dynamodb.send.mockResolvedValueOnce({
      Table: {
        TableName: "orders",
        AttributeDefinitions: [
          { AttributeName: "id", AttributeType: "S" },
          { AttributeName: "created_at", AttributeType: "N" },
        ],
        KeySchema: [{ AttributeName: "id", KeyType: "HASH" }],
        GlobalSecondaryIndexes: [{
          IndexName: "created-idx", IndexStatus: "ACTIVE",
          KeySchema: [{ AttributeName: "created_at", KeyType: "HASH" }],
          Projection: { ProjectionType: "ALL" },
        }],
        LocalSecondaryIndexes: [],
      },
    });

    const result = await tableSchemaInspectorHandler({ table_name: "orders" }, ctx);

    expect(result.content).toContain("orders");
    expect(result.content).toContain("created-idx");
    expect(result.content).toContain("HASH");
  });

  it("throws on missing table_name", async () => {
    const ctx = makeCtx();
    await expect(tableSchemaInspectorHandler({}, ctx)).rejects.toThrow();
  });
});
