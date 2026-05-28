import { describe, it, expect, vi, afterEach } from "vitest";
import { describeLogStreamsHandler } from "./handler.js";

vi.mock("@aws-sdk/client-cloudwatch-logs", () => ({
  CloudWatchLogsClient: vi.fn(function() {}),
  DescribeLogStreamsCommand: vi.fn(function() {}),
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

describe("describeLogStreamsHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns stream list with storage info", async () => {
    const ctx = makeCtx();
    ctx.provider.logs.send.mockResolvedValueOnce({
      logStreams: [
        { logStreamName: "2026/03/23/[$LATEST]abc123", storedBytes: 10240, firstEventTimestamp: Date.now() - 3600000, lastEventTimestamp: Date.now() },
        { logStreamName: "2026/03/23/[$LATEST]def456", storedBytes: 5120, firstEventTimestamp: Date.now() - 7200000, lastEventTimestamp: Date.now() - 1800000 },
      ],
    });

    const result = await describeLogStreamsHandler({ log_group_name: "/aws/lambda/my-func" }, ctx);
    expect(result.content).toContain("abc123");
    expect(result.content).toContain("def456");
    expect(result.hints.length).toBeGreaterThan(0);
  });

  it("validates log_group_name is required", async () => {
    const ctx = makeCtx();
    await expect(describeLogStreamsHandler({}, ctx)).rejects.toThrow("Log group name");
  });

  it("throws noDataError when no streams", async () => {
    const ctx = makeCtx();
    ctx.provider.logs.send.mockResolvedValueOnce({ logStreams: [] });
    await expect(describeLogStreamsHandler({ log_group_name: "/aws/lambda/none" }, ctx)).rejects.toThrow("No data found");
  });
});
