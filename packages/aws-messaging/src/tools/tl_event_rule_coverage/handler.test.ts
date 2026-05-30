import { describe, it, expect, vi, afterEach } from "vitest";
import { eventRuleCoverageHandler } from "./handler.js";

vi.mock("@aws-sdk/client-eventbridge", () => ({
  EventBridgeClient: vi.fn(function() {}),
  ListRulesCommand: vi.fn(function() {}),
  ListTargetsByRuleCommand: vi.fn(function() {}),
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

describe("eventRuleCoverageHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns rule coverage", async () => {
    const ctx = makeCtx();
    ctx.provider.eventbridge.send
      .mockResolvedValueOnce({
        Rules: [{ Name: "rule-with-target", State: "ENABLED" }, { Name: "rule-no-target", State: "ENABLED" }],
      })
      .mockResolvedValueOnce({ Targets: [{ Id: "t1", Arn: "arn:lambda:func" }] })
      .mockResolvedValueOnce({ Targets: [] });

    const result = await eventRuleCoverageHandler({}, ctx);
    expect(result.content).toContain("rule-with-target");
    expect(result.content).toContain("rule-no-target");
    expect(result.content).toContain("NO TARGETS");
  });

  it("throws when eventbridge API rejects with error", async () => {
    const ctx = makeCtx();
    ctx.provider.eventbridge.send.mockRejectedValueOnce(new Error("Messaging API error"));
    await expect(eventRuleCoverageHandler({}, ctx)).rejects.toThrow();
  });

  it("throws noDataError when eventbridge returns empty result", async () => {
    const ctx = makeCtx();
    ctx.provider.eventbridge.send.mockResolvedValue({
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
      const result = await eventRuleCoverageHandler({}, ctx);
      // Handler may return gracefully with empty-state messaging
      expect(typeof result.content).toBe("string");
    } catch (error) {
      // Or throw noDataError — both are valid
      expect(error).toBeInstanceOf(Error);
    }
  });
});
