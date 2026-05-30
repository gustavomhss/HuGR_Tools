import { describe, it, expect, vi, afterEach } from "vitest";
import { sqsQueueInventoryHandler } from "./handler.js";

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

describe("sqsQueueInventoryHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns queue inventory", async () => {
    const ctx = makeCtx();
    ctx.provider.sqs.send
      .mockResolvedValueOnce({ QueueUrls: ["https://sqs.us-east-1.amazonaws.com/123/my-queue"] })
      .mockResolvedValueOnce({
        Attributes: { ApproximateNumberOfMessages: "42", ApproximateNumberOfMessagesNotVisible: "3", ApproximateNumberOfMessagesDelayed: "0" },
      });

    const result = await sqsQueueInventoryHandler({}, ctx);
    expect(result.content).toContain("my-queue");
    expect(result.content).toContain("42");
  });

  it("throws noDataError when no queues", async () => {
    const ctx = makeCtx();
    ctx.provider.sqs.send.mockResolvedValueOnce({ QueueUrls: [] });
    await expect(sqsQueueInventoryHandler({}, ctx)).rejects.toThrow("No data found");
  });

  it("throws when sqs API rejects with error", async () => {
    const ctx = makeCtx();
    ctx.provider.sqs.send.mockRejectedValueOnce(new Error("Messaging API error"));
    await expect(sqsQueueInventoryHandler({}, ctx)).rejects.toThrow();
  });
});
