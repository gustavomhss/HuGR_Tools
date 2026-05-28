import { describe, it, expect, vi, afterEach } from "vitest";
import { describeLogGroupsHandler } from "./handler.js";

vi.mock("@aws-sdk/client-cloudwatch-logs", () => ({
  CloudWatchLogsClient: vi.fn(function() {}),
  DescribeLogGroupsCommand: vi.fn(function() {}),
}));

function makeCtx() {
  return {
    provider: {
      metrics: { send: vi.fn() },
      logs: { send: vi.fn() },
    },
    user: { id: "test", tier: "enterprise" },
  } as any;
}

describe("describeLogGroupsHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns log group list with storage info", async () => {
    const ctx = makeCtx();
    ctx.provider.logs.send.mockResolvedValueOnce({
      logGroups: [
        { logGroupName: "/aws/lambda/my-func", storedBytes: 1048576, retentionInDays: 30, creationTime: Date.now() },
        { logGroupName: "/aws/ecs/my-service", storedBytes: 5242880, retentionInDays: null, creationTime: Date.now() },
      ],
    });

    const result = await describeLogGroupsHandler({}, ctx);
    expect(result.content).toContain("/aws/lambda/my-func");
    expect(result.content).toContain("NEVER EXPIRE");
    expect(result.content).toContain("Without retention policy: 1");
    expect(result.hints.length).toBeGreaterThan(0);
  });

  it("throws noDataError when no log groups", async () => {
    const ctx = makeCtx();
    ctx.provider.logs.send.mockResolvedValueOnce({ logGroups: [] });
    await expect(describeLogGroupsHandler({}, ctx)).rejects.toThrow("No data found");
  });
});
