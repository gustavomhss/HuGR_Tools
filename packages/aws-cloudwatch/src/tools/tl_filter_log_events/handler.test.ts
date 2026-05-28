import { describe, it, expect, vi, afterEach } from "vitest";
import { filterLogEventsHandler } from "./handler.js";

vi.mock("@aws-sdk/client-cloudwatch-logs", () => ({
  CloudWatchLogsClient: vi.fn(function() {}),
  FilterLogEventsCommand: vi.fn(function() {}),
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

describe("filterLogEventsHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns filtered events with stream distribution", async () => {
    const ctx = makeCtx();
    ctx.provider.logs.send.mockResolvedValueOnce({
      events: [
        { timestamp: Date.now() - 5000, logStreamName: "stream-1", message: "ERROR: something failed" },
        { timestamp: Date.now() - 3000, logStreamName: "stream-1", message: "ERROR: timeout occurred" },
        { timestamp: Date.now() - 1000, logStreamName: "stream-2", message: "ERROR: connection refused" },
      ],
    });

    const result = await filterLogEventsHandler({
      log_group_name: "/aws/lambda/api",
      filter_pattern: "ERROR",
    }, ctx);

    expect(result.content).toContain("something failed");
    expect(result.content).toContain("Events: 3");
    expect(result.content).toContain("Streams: 2");
    expect(result.hints.length).toBeGreaterThan(0);
  });

  it("validates log_group_name is required", async () => {
    const ctx = makeCtx();
    await expect(filterLogEventsHandler({}, ctx)).rejects.toThrow("Log group name");
  });

  it("throws noDataError when no events", async () => {
    const ctx = makeCtx();
    ctx.provider.logs.send.mockResolvedValueOnce({ events: [] });
    await expect(filterLogEventsHandler({ log_group_name: "/aws/lambda/api" }, ctx)).rejects.toThrow("No data found");
  });
});
