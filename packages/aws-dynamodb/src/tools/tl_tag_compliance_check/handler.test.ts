import { describe, it, expect, vi, afterEach } from "vitest";
import { tagComplianceCheckHandler } from "./handler.js";

vi.mock("@aws-sdk/client-dynamodb", () => ({
  DynamoDBClient: vi.fn(function () {}),
  ListTablesCommand: vi.fn(function () {}),
  DescribeTableCommand: vi.fn(function () {}),
  ListTagsOfResourceCommand: vi.fn(function () {}),
}));

function makeCtx() {
  return {
    provider: { dynamodb: { send: vi.fn() } },
    user: { id: "test", tier: "enterprise" },
  } as any;
}

describe("tagComplianceCheckHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("checks tag compliance for a specific table", async () => {
    const ctx = makeCtx();
    ctx.provider.dynamodb.send
      .mockResolvedValueOnce({ Table: { TableName: "users", TableArn: "arn:aws:dynamodb:us-east-1:123:table/users" } })
      .mockResolvedValueOnce({ Tags: [{ Key: "env", Value: "prod" }, { Key: "team", Value: "backend" }] });

    const result = await tagComplianceCheckHandler({ table_name: "users" }, ctx);

    expect(result.content).toContain("users");
    expect(result.content).toContain("YES");
  });

  it("detects missing required tags", async () => {
    const ctx = makeCtx();
    ctx.provider.dynamodb.send
      .mockResolvedValueOnce({ Table: { TableName: "logs", TableArn: "arn:aws:dynamodb:us-east-1:123:table/logs" } })
      .mockResolvedValueOnce({ Tags: [] });

    const result = await tagComplianceCheckHandler({ table_name: "logs", required_tags: ["env"] }, ctx);

    expect(result.content).toContain("NO");
    expect(result.content).toContain("env");
  });
});
