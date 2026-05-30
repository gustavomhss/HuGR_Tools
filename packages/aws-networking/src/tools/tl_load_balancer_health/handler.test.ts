import { describe, it, expect, vi, afterEach } from "vitest";
import { loadBalancerHealthHandler } from "./handler.js";

vi.mock("@aws-sdk/client-elastic-load-balancing-v2", () => ({
  ElasticLoadBalancingV2Client: vi.fn(function() {}),
  DescribeLoadBalancersCommand: vi.fn(function() {}),
  DescribeTargetGroupsCommand: vi.fn(function() {}),
  DescribeTargetHealthCommand: vi.fn(function() {}),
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

describe("loadBalancerHealthHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns formatted output for happy path", async () => {
    const ctx = makeCtx();
    ctx.provider.elb.send
      .mockResolvedValueOnce({
        LoadBalancers: [{
          LoadBalancerArn: "arn:aws:elb:us-east-1:123:lb/my-alb",
          LoadBalancerName: "my-alb", Type: "application",
          State: { Code: "active" }, Scheme: "internet-facing",
          DNSName: "my-alb-123.elb.amazonaws.com",
        }],
      })
      .mockResolvedValueOnce({
        TargetGroups: [{
          TargetGroupArn: "arn:tg/my-tg", TargetGroupName: "my-tg",
          Protocol: "HTTP", Port: 80,
        }],
      })
      .mockResolvedValueOnce({
        TargetHealthDescriptions: [{
          Target: { Id: "i-abc123", Port: 80 },
          TargetHealth: { State: "healthy" },
        }],
      });

    const result = await loadBalancerHealthHandler({}, ctx);
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("my-alb");
    expect(result.content).toContain("active");
    expect(result.content).toContain("healthy");
    expect(Array.isArray(result.hints)).toBe(true);
  });

  it("throws noDataError when no load balancers", async () => {
    const ctx = makeCtx();
    ctx.provider.elb.send.mockResolvedValueOnce({ LoadBalancers: [] });
    await expect(loadBalancerHealthHandler({}, ctx)).rejects.toThrow("No data found");
  });

  it("throws when elb API rejects with error", async () => {
    const ctx = makeCtx();
    ctx.provider.elb.send.mockRejectedValueOnce(new Error("Network API error"));
    await expect(loadBalancerHealthHandler({}, ctx)).rejects.toThrow();
  });
});
