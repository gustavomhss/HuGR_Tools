import { describe, it, expect, vi, afterEach } from "vitest";
import { eventRuleCoverageHandler } from "./handler.js";

vi.mock("@aws-sdk/client-eventbridge", () => ({
  EventBridgeClient: vi.fn(function() {}),
  ListRulesCommand: vi.fn(function() {}),
  ListTargetsByRuleCommand: vi.fn(function() {}),
}));

function makeCtx() {
  return {
    sns: { send: vi.fn() },
    sqs: { send: vi.fn() },
    eventbridge: { send: vi.fn() },
    sfn: { send: vi.fn() },
    user: { id: "test", tier: "enterprise" },
  } as any;
}

describe("eventRuleCoverageHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns rule coverage", async () => {
    const ctx = makeCtx();
    ctx.eventbridge.send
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
});
