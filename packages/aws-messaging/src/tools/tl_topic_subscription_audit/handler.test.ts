import { describe, it, expect, vi, afterEach } from "vitest";
import { topicSubscriptionAuditHandler } from "./handler.js";
vi.mock("@aws-sdk/client-sns", () => ({ SNSClient: vi.fn(function() {}), ListSubscriptionsByTopicCommand: vi.fn(function() {}) }));
function makeCtx() { return { provider: { eventbridge: { send: vi.fn() }, sfn: { send: vi.fn() }, sns: { send: vi.fn() }, sqs: { send: vi.fn() } }, user: { id: "t", tier: "enterprise" } } as any; }
describe("topicSubscriptionAuditHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });
  it("returns subscriptions", async () => {
    const ctx = makeCtx();
    ctx.provider.sns.send.mockResolvedValueOnce({
      Subscriptions: [{ Protocol: "https", Endpoint: "https://api.example.com/hook" }, { Protocol: "sqs", Endpoint: "arn:sqs:queue" }],
    });
    const r = await topicSubscriptionAuditHandler({ topic_arn: "arn:topic" }, ctx);
    expect(r.content).toContain("https");
    expect(r.content).toContain("sqs");
  });
  it("throws on missing topic_arn", async () => {
    await expect(topicSubscriptionAuditHandler({}, makeCtx())).rejects.toThrow();
  });

  it("throws when sns API rejects with error", async () => {
    const ctx = makeCtx();
    ctx.provider.sns.send.mockRejectedValueOnce(new Error("Messaging API error"));
    await expect(topicSubscriptionAuditHandler({ topic_arn: "arn:topic" }, ctx)).rejects.toThrow();
  });
});
