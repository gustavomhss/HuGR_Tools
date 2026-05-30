import { describe, it, expect, vi, afterEach } from "vitest";
import { snsTopicInventoryHandler } from "./handler.js";

vi.mock("@aws-sdk/client-sns", () => ({
  SNSClient: vi.fn(function() {}),
  ListTopicsCommand: vi.fn(function() {}),
  GetTopicAttributesCommand: vi.fn(function() {}),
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

describe("snsTopicInventoryHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns topic inventory", async () => {
    const ctx = makeCtx();
    ctx.provider.sns.send
      .mockResolvedValueOnce({ Topics: [{ TopicArn: "arn:aws:sns:us-east-1:123:my-topic" }] })
      .mockResolvedValueOnce({
        Attributes: { TopicArn: "arn:aws:sns:us-east-1:123:my-topic", SubscriptionsConfirmed: "3", SubscriptionsPending: "0" },
      });

    const result = await snsTopicInventoryHandler({}, ctx);
    expect(result.content).toContain("my-topic");
    expect(result.content).toContain("3");
  });

  it("throws noDataError when no topics", async () => {
    const ctx = makeCtx();
    ctx.provider.sns.send.mockResolvedValueOnce({ Topics: [] });
    await expect(snsTopicInventoryHandler({}, ctx)).rejects.toThrow("No data found");
  });

  it("throws when sns API rejects with error", async () => {
    const ctx = makeCtx();
    ctx.provider.sns.send.mockRejectedValueOnce(new Error("Messaging API error"));
    await expect(snsTopicInventoryHandler({}, ctx)).rejects.toThrow();
  });
});
