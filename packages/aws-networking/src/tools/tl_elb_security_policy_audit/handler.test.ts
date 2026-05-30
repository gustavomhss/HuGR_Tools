import { describe, it, expect, vi, afterEach } from "vitest";
import { elbSecurityPolicyAuditHandler } from "./handler.js";

vi.mock("@aws-sdk/client-elastic-load-balancing-v2", () => ({
  ElasticLoadBalancingV2Client: vi.fn(function() {}),
  DescribeListenersCommand: vi.fn(function() {}),
  DescribeSSLPoliciesCommand: vi.fn(function() {}),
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

describe("elbSecurityPolicyAuditHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns TLS policy details", async () => {
    const ctx = makeCtx();
    ctx.provider.elb.send
      .mockResolvedValueOnce({
        Listeners: [{ ListenerArn: "arn:l/1", Port: 443, Protocol: "HTTPS", SslPolicy: "ELBSecurityPolicy-TLS13-1-2-2021-06" }],
      })
      .mockResolvedValueOnce({
        SslPolicies: [{ Name: "ELBSecurityPolicy-TLS13-1-2-2021-06", SslProtocols: ["TLSv1.3", "TLSv1.2"], Ciphers: [{ Name: "TLS_AES_128_GCM_SHA256" }] }],
      });

    const result = await elbSecurityPolicyAuditHandler({ load_balancer_arn: "arn:lb/test" }, ctx);
    expect(result.content).toContain("TLS");
    expect(result.content).toContain("ELBSecurityPolicy");
  });

  it("throws on missing load_balancer_arn", async () => {
    const ctx = makeCtx();
    await expect(elbSecurityPolicyAuditHandler({}, ctx)).rejects.toThrow();
  });

  it("throws when elb API rejects with error", async () => {
    const ctx = makeCtx();
    ctx.provider.elb.send.mockRejectedValueOnce(new Error("Network API error"));
    await expect(elbSecurityPolicyAuditHandler({ load_balancer_arn: "arn:lb/test" }, ctx)).rejects.toThrow();
  });
});
