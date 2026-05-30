import { describe, it, expect, vi, afterEach } from "vitest";
import { sqsConsumerHealthHandler } from "./handler.js";
vi.mock("@aws-sdk/client-sqs", () => ({ SQSClient: vi.fn(function() {}), GetQueueAttributesCommand: vi.fn(function() {}) }));
function makeCtx() { return { provider: { eventbridge: { send: vi.fn() }, sfn: { send: vi.fn() }, sns: { send: vi.fn() }, sqs: { send: vi.fn() } }, user: { id: "t", tier: "enterprise" } } as any; }
describe("sqsConsumerHealthHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });
  it("returns consumer health", async () => {
    const ctx = makeCtx();
    ctx.provider.sqs.send.mockResolvedValueOnce({ Attributes: { ApproximateNumberOfMessages: "150", ApproximateNumberOfMessagesNotVisible: "10", ApproximateNumberOfMessagesDelayed: "5", VisibilityTimeout: "30" } });
    const r = await sqsConsumerHealthHandler({ queue_url: "https://sqs.us-east-1.amazonaws.com/123/my-queue" }, ctx);
    expect(r.content).toContain("my-queue");
    expect(r.content).toContain("150");
    expect(r.content).toContain("10");
  });
  it("throws on missing queue_url", async () => {
    await expect(sqsConsumerHealthHandler({}, makeCtx())).rejects.toThrow();
  });

  it("throws when sqs API rejects with error", async () => {
    const ctx = makeCtx();
    ctx.provider.sqs.send.mockRejectedValueOnce(new Error("Messaging API error"));
    await expect(sqsConsumerHealthHandler({ queue_url: "https://sqs.us-east-1.amazonaws.com/123/my-queue" }, ctx)).rejects.toThrow();
  });
});
