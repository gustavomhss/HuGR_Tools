import { describe, it, expect, vi, afterEach } from "vitest";
import { ttlConfigurationAuditHandler } from "./handler.js";

vi.mock("@aws-sdk/client-dynamodb", () => ({
  DynamoDBClient: vi.fn(function () {}),
  ListTablesCommand: vi.fn(function () {}),
  DescribeTableCommand: vi.fn(function () {}),
  DescribeTimeToLiveCommand: vi.fn(function () {}),
}));

function makeCtx() {
  return {
    provider: { dynamodb: { send: vi.fn() } },
    user: { id: "test", tier: "enterprise" },
  } as any;
}

describe("ttlConfigurationAuditHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("audits TTL for a specific table", async () => {
    const ctx = makeCtx();
    ctx.provider.dynamodb.send
      .mockResolvedValueOnce({ Table: { TableName: "users", ItemCount: 500 } })
      .mockResolvedValueOnce({ TimeToLiveDescription: { TimeToLiveStatus: "ENABLED", AttributeName: "ttl" } });

    const result = await ttlConfigurationAuditHandler({ table_name: "users" }, ctx);

    expect(result.content).toContain("users");
    expect(result.content).toContain("ENABLED");
  });

  it("audits all tables when no table_name provided", async () => {
    const ctx = makeCtx();
    ctx.provider.dynamodb.send
      .mockResolvedValueOnce({ TableNames: ["t1"] })
      .mockResolvedValueOnce({ Table: { TableName: "t1", ItemCount: 100 } })
      .mockResolvedValueOnce({ TimeToLiveDescription: { TimeToLiveStatus: "DISABLED" } });

    const result = await ttlConfigurationAuditHandler({}, ctx);

    expect(result.content).toContain("t1");
    expect(result.content).toContain("DISABLED");
  });
});
