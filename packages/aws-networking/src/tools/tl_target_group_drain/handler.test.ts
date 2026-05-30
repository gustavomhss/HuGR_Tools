import { describe, it, expect, vi, afterEach } from "vitest";
import { targetGroupDrainHandler } from "./handler.js";

vi.mock("@aws-sdk/client-elastic-load-balancing-v2", () => ({
  ElasticLoadBalancingV2Client: vi.fn(function() {}),
  DescribeTargetGroupsCommand: vi.fn(function() {}),
  DescribeTargetHealthCommand: vi.fn(function() {}),
  DescribeTargetGroupAttributesCommand: vi.fn(function() {}),
}));

function makeCtx() {
  return {
    provider: {
      elb: { send: vi.fn() },
      route53: { send: vi.fn() },
      cloudfront: { send: vi.fn() },
      apigateway: { send: vi.fn() },
    },
    user: { id: "test", tier: "enterprise" },
  } as any;
}

describe("targetGroupDrainHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns drain status for happy path", async () => {
    const ctx = makeCtx();
    ctx.provider.elb.send
      .mockResolvedValueOnce({ TargetGroups: [{ TargetGroupName: "my-tg" }] })
      .mockResolvedValueOnce({
        TargetHealthDescriptions: [
          { Target: { Id: "i-abc", Port: 80 }, TargetHealth: { State: "healthy" } },
          { Target: { Id: "i-def", Port: 80 }, TargetHealth: { State: "draining" } },
        ],
      })
      .mockResolvedValueOnce({
        Attributes: [{ Key: "deregistration_delay.timeout_seconds", Value: "300" }],
      });

    const result = await targetGroupDrainHandler({ target_group_arn: "arn:tg/test" }, ctx);
    expect(result.content).toContain("my-tg");
    expect(result.content).toContain("draining");
    expect(result.content).toContain("300");
  });

  it("throws on missing target_group_arn", async () => {
    const ctx = makeCtx();
    await expect(targetGroupDrainHandler({}, ctx)).rejects.toThrow();
  });

  it("throws when elb API rejects with error", async () => {
    const ctx = makeCtx();
    ctx.provider.elb.send.mockRejectedValueOnce(new Error("Network API error"));
    await expect(targetGroupDrainHandler({ target_group_arn: "arn:tg/test" }, ctx)).rejects.toThrow();
  });
});
