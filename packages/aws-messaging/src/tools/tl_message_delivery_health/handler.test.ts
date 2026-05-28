import { describe, it, expect, vi, afterEach } from "vitest";
import { messageDeliveryHealthHandler } from "./handler.js";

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

describe("messageDeliveryHealthHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns delivery health overview", async () => {
    const ctx = makeCtx();
    ctx.provider.sqs.send
      .mockResolvedValueOnce({ QueueUrls: ["https://sqs.us-east-1.amazonaws.com/123/orders-queue"] })
      .mockResolvedValueOnce({ Attributes: { ApproximateNumberOfMessages: "10", ApproximateNumberOfMessagesNotVisible: "2", ApproximateNumberOfMessagesDelayed: "0" } });

    const result = await messageDeliveryHealthHandler({}, ctx);
    expect(result.content).toContain("orders-queue");
    expect(result.content).toContain("10");
  });
});
