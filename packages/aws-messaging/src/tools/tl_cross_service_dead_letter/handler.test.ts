import { describe, it, expect, vi, afterEach } from "vitest";
import { crossServiceDeadLetterHandler } from "./handler.js";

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

describe("crossServiceDeadLetterHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns DLQ analysis", async () => {
    const ctx = makeCtx();
    ctx.provider.sqs.send
      .mockResolvedValueOnce({ QueueUrls: ["https://sqs.us-east-1.amazonaws.com/123/orders-dlq"] })
      .mockResolvedValueOnce({ Attributes: { ApproximateNumberOfMessages: "15" } });

    const result = await crossServiceDeadLetterHandler({}, ctx);
    expect(result.content).toContain("orders-dlq");
    expect(result.content).toContain("15");
  });
});
