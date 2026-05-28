import { describe, it, expect, vi, afterEach } from "vitest";
import { getLogEventsHandler } from "./handler.js";

vi.mock("@aws-sdk/client-cloudwatch-logs", () => ({
  CloudWatchLogsClient: vi.fn(function() {}),
  GetLogEventsCommand: vi.fn(function() {}),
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

describe("getLogEventsHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns log events for a stream", async () => {
    const ctx = makeCtx();
    ctx.provider.logs.send.mockResolvedValueOnce({
      events: [
        { timestamp: Date.now() - 5000, message: "START RequestId: abc-123" },
        { timestamp: Date.now() - 3000, message: "Processing event..." },
        { timestamp: Date.now() - 1000, message: "END RequestId: abc-123" },
      ],
    });

    const result = await getLogEventsHandler({
      log_group_name: "/aws/lambda/my-func",
      log_stream_name: "2026/03/23/[$LATEST]abc",
    }, ctx);

    expect(result.content).toContain("RequestId");
    expect(result.content).toContain("Events: 3");
    expect(result.hints.length).toBeGreaterThan(0);
  });

  it("validates required params", async () => {
    const ctx = makeCtx();
    await expect(getLogEventsHandler({}, ctx)).rejects.toThrow("Log group name");
    await expect(getLogEventsHandler({ log_group_name: "/test" }, ctx)).rejects.toThrow("Log stream name");
  });

  it("throws noDataError when no events", async () => {
    const ctx = makeCtx();
    ctx.provider.logs.send.mockResolvedValueOnce({ events: [] });
    await expect(getLogEventsHandler({
      log_group_name: "/test",
      log_stream_name: "stream-1",
    }, ctx)).rejects.toThrow("No data found");
  });
});
