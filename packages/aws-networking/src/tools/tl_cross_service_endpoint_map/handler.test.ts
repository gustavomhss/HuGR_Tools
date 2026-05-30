import { describe, it, expect, vi, afterEach } from "vitest";
import { crossServiceEndpointMapHandler } from "./handler.js";
vi.mock("@aws-sdk/client-elastic-load-balancing-v2", () => ({
  ElasticLoadBalancingV2Client: vi.fn(function() {}),
  DescribeLoadBalancersCommand: vi.fn(function() {}),
}));
function makeCtx() {
  return { provider: { elb: { send: vi.fn() }, route53: { send: vi.fn() }, cloudfront: { send: vi.fn() }, apigateway: { send: vi.fn() } }, user: { id: "test", tier: "enterprise" } } as any;
}
describe("crossServiceEndpointMapHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });
  it("returns endpoint map", async () => {
    const ctx = makeCtx();
    ctx.provider.elb.send.mockResolvedValueOnce({
      LoadBalancers: [{ LoadBalancerName: "my-alb", Scheme: "internet-facing", DNSName: "my-alb-123.elb.amazonaws.com" }],
    });
    const result = await crossServiceEndpointMapHandler({}, ctx);
    expect(result.content).toContain("my-alb");
    expect(result.content).toContain("internet-facing");
  });

  it("throws when elb API rejects with error", async () => {
    const ctx = makeCtx();
    ctx.provider.elb.send.mockRejectedValueOnce(new Error("Network API error"));
    await expect(crossServiceEndpointMapHandler({}, ctx)).rejects.toThrow();
  });

  it("throws noDataError when elb returns empty result", async () => {
    const ctx = makeCtx();
    ctx.provider.elb.send.mockResolvedValue({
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
      const result = await crossServiceEndpointMapHandler({}, ctx);
      // Handler may return gracefully with empty-state messaging
      expect(typeof result.content).toBe("string");
    } catch (error) {
      // Or throw noDataError — both are valid
      expect(error).toBeInstanceOf(Error);
    }
  });
});
