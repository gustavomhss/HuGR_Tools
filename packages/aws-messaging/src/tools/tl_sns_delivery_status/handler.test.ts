import { describe, it, expect, vi, afterEach } from "vitest";
import { snsDeliveryStatusHandler } from "./handler.js";
vi.mock("@aws-sdk/client-sns", () => ({ SNSClient: vi.fn(function() {}), GetTopicAttributesCommand: vi.fn(function() {}) }));
function makeCtx() { return { provider: { eventbridge: { send: vi.fn() }, sfn: { send: vi.fn() }, sns: { send: vi.fn() }, sqs: { send: vi.fn() } }, user: { id: "t", tier: "enterprise" } } as any; }
describe("snsDeliveryStatusHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });
  it("returns delivery status", async () => {
    const ctx = makeCtx();
    ctx.provider.sns.send.mockResolvedValueOnce({ Attributes: { SubscriptionsConfirmed: "5", HTTPSuccessFeedbackRoleArn: "arn:role" } });
    const r = await snsDeliveryStatusHandler({ topic_arn: "arn:aws:sns:us-east-1:123:my-topic" }, ctx);
    expect(r.content).toContain("my-topic");
    expect(r.content).toContain("5");
  });
  it("throws on missing topic_arn", async () => {
    await expect(snsDeliveryStatusHandler({}, makeCtx())).rejects.toThrow();
  });

  it("throws when sns API rejects with error", async () => {
    const ctx = makeCtx();
    ctx.provider.sns.send.mockRejectedValueOnce(new Error("Messaging API error"));
    await expect(snsDeliveryStatusHandler({ topic_arn: "arn:aws:sns:us-east-1:123:my-topic" }, ctx)).rejects.toThrow();
  });
});
