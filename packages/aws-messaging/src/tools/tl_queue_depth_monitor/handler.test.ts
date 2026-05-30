import { describe, it, expect, vi, afterEach } from "vitest";
import { queueDepthMonitorHandler } from "./handler.js";

vi.mock("@aws-sdk/client-sqs", () => ({
  SQSClient: vi.fn(function() {}),
  ListQueuesCommand: vi.fn(function() {}),
  GetQueueAttributesCommand: vi.fn(function() {}),
}));

function makeCtx() {
  return {
    provider: {
      eventbridge: { send: vi.fn() },
      sfn: { send: vi.fn() },
      sns: { send: vi.fn() },
      sqs: { send: vi.fn() },
    },
    user: { id: "test", tier: "enterprise" },
  } as any;
}

describe("queueDepthMonitorHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns queue depths with alert", async () => {
    const ctx = makeCtx();
    ctx.provider.sqs.send
      .mockResolvedValueOnce({ QueueUrls: ["https://sqs.us-east-1.amazonaws.com/123/queue-a"] })
      .mockResolvedValueOnce({ Attributes: { ApproximateNumberOfMessages: "500", ApproximateNumberOfMessagesNotVisible: "20" } });

    const result = await queueDepthMonitorHandler({}, ctx);
    expect(result.content).toContain("queue-a");
    expect(result.content).toContain("500");
  });

  it("throws noDataError when no queues", async () => {
    const ctx = makeCtx();
    ctx.provider.sqs.send.mockResolvedValueOnce({ QueueUrls: [] });
    await expect(queueDepthMonitorHandler({}, ctx)).rejects.toThrow("No data found");
  });

  it("throws when sqs API rejects with error", async () => {
    const ctx = makeCtx();
    ctx.provider.sqs.send.mockRejectedValueOnce(new Error("Messaging API error"));
    await expect(queueDepthMonitorHandler({}, ctx)).rejects.toThrow();
  });
});
