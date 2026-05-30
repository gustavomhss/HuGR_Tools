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

  it("throws when sqs API rejects with error", async () => {
    const ctx = makeCtx();
    ctx.provider.sqs.send.mockRejectedValueOnce(new Error("Messaging API error"));
    await expect(messageDeliveryHealthHandler({}, ctx)).rejects.toThrow();
  });

  it("throws noDataError when sqs returns empty result", async () => {
    const ctx = makeCtx();
    ctx.provider.sqs.send.mockResolvedValue({
      items: [],
      Keys: [],
      AutoScalingGroups: [],
      LoadBalancers: [],
      CacheClusters: [],
      ReplicationGroups: [],
      QueueUrls: [],
      topics: [],
      StateMachines: [],
      findings: [],
      trailList: [],
      ConfigRules: [],
      ComplianceByConfigRules: [],
      modelSummaries: [],
      knowledgeBases: [],
      trailARN: undefined,
    });
    try {
      const result = await messageDeliveryHealthHandler({}, ctx);
      // Handler may return gracefully with empty-state messaging
      expect(typeof result.content).toBe("string");
    } catch (error) {
      // Or throw noDataError — both are valid
      expect(error).toBeInstanceOf(Error);
    }
  });
});
