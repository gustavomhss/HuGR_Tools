import { describe, it, expect, vi, afterEach } from "vitest";
import { sslCertificateExpiryHandler } from "./handler.js";

vi.mock("@aws-sdk/client-elastic-load-balancing-v2", () => ({
  ElasticLoadBalancingV2Client: vi.fn(function() {}),
  DescribeListenersCommand: vi.fn(function() {}),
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

describe("sslCertificateExpiryHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns certificate info", async () => {
    const ctx = makeCtx();
    ctx.provider.elb.send.mockResolvedValueOnce({
      Listeners: [{
        ListenerArn: "arn:l/1", Port: 443, Protocol: "HTTPS",
        Certificates: [{ CertificateArn: "arn:acm:us-east-1:123:certificate/abc" }],
        SslPolicy: "ELBSecurityPolicy-2016-08",
      }],
    });

    const result = await sslCertificateExpiryHandler({ load_balancer_arn: "arn:lb/test" }, ctx);
    expect(result.content).toContain("443");
    expect(result.content).toContain("HTTPS");
    expect(result.content).toContain("certificate");
  });

  it("throws on missing load_balancer_arn", async () => {
    const ctx = makeCtx();
    await expect(sslCertificateExpiryHandler({}, ctx)).rejects.toThrow();
  });

  it("throws when elb API rejects with error", async () => {
    const ctx = makeCtx();
    ctx.provider.elb.send.mockRejectedValueOnce(new Error("Network API error"));
    await expect(sslCertificateExpiryHandler({ load_balancer_arn: "arn:lb/test" }, ctx)).rejects.toThrow();
  });
});
