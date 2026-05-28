import { describe, it, expect, vi, afterEach } from "vitest";
import { dlqOverflowAlertHandler } from "./handler.js";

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

describe("dlqOverflowAlertHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns DLQ overflow info", async () => {
    const ctx = makeCtx();
    ctx.provider.sqs.send
      .mockResolvedValueOnce({ QueueUrls: ["https://sqs.us-east-1.amazonaws.com/123/my-dlq"] })
      .mockResolvedValueOnce({ Attributes: { ApproximateNumberOfMessages: "25" } });

    const result = await dlqOverflowAlertHandler({}, ctx);
    expect(result.content).toContain("my-dlq");
    expect(result.content).toContain("25");
  });
});
