import { describe, it, expect, vi, afterEach } from "vitest";
import { elbListenerRuleAuditHandler } from "./handler.js";

vi.mock("@aws-sdk/client-elastic-load-balancing-v2", () => ({
  ElasticLoadBalancingV2Client: vi.fn(function() {}),
  DescribeListenersCommand: vi.fn(function() {}),
  DescribeRulesCommand: vi.fn(function() {}),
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

describe("elbListenerRuleAuditHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns listener rules for happy path", async () => {
    const ctx = makeCtx();
    ctx.provider.elb.send
      .mockResolvedValueOnce({
        Listeners: [{ ListenerArn: "arn:listener/abc", Port: 443, Protocol: "HTTPS" }],
      })
      .mockResolvedValueOnce({
        Rules: [{ Priority: "100", Conditions: [{ Field: "path-pattern", Values: ["/api/*"] }], Actions: [{ Type: "forward" }] }],
      });

    const result = await elbListenerRuleAuditHandler({ load_balancer_arn: "arn:lb/test" }, ctx);
    expect(result.content).toContain("HTTPS");
    expect(result.content).toContain("/api/*");
  });

  it("throws on missing load_balancer_arn", async () => {
    const ctx = makeCtx();
    await expect(elbListenerRuleAuditHandler({}, ctx)).rejects.toThrow();
  });

  it("throws when elb API rejects with error", async () => {
    const ctx = makeCtx();
    ctx.provider.elb.send.mockRejectedValueOnce(new Error("Network API error"));
    await expect(elbListenerRuleAuditHandler({ load_balancer_arn: "arn:lb/test" }, ctx)).rejects.toThrow();
  });
});
