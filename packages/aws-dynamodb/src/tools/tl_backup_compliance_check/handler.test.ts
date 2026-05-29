import { describe, it, expect, vi, afterEach } from "vitest";
import { backupComplianceCheckHandler } from "./handler.js";

vi.mock("@aws-sdk/client-dynamodb", () => ({
  DynamoDBClient: vi.fn(function () {}),
  ListTablesCommand: vi.fn(function () {}),
  DescribeContinuousBackupsCommand: vi.fn(function () {}),
  ListBackupsCommand: vi.fn(function () {}),
}));

function makeCtx() {
  return {
    provider: { dynamodb: { send: vi.fn() } },
    user: { id: "test", tier: "enterprise" },
  } as any;
}

describe("backupComplianceCheckHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("checks backup compliance for a specific table", async () => {
    const ctx = makeCtx();
    ctx.provider.dynamodb.send
      .mockResolvedValueOnce({
        ContinuousBackupsDescription: {
          PointInTimeRecoveryDescription: { PointInTimeRecoveryStatus: "ENABLED" },
        },
      })
      .mockResolvedValueOnce({ BackupSummaries: [] });

    const result = await backupComplianceCheckHandler({ table_name: "users" }, ctx);

    expect(result.content).toContain("users");
    expect(result.content).toContain("ENABLED");
    expect(result.content).toContain("YES");
  });

  it("flags non-compliant tables", async () => {
    const ctx = makeCtx();
    ctx.provider.dynamodb.send
      .mockResolvedValueOnce({
        ContinuousBackupsDescription: {
          PointInTimeRecoveryDescription: { PointInTimeRecoveryStatus: "DISABLED" },
        },
      })
      .mockResolvedValueOnce({ BackupSummaries: [] });

    const result = await backupComplianceCheckHandler({ table_name: "logs" }, ctx);

    expect(result.content).toContain("DISABLED");
    expect(result.content).toContain("NO");
  });
});
