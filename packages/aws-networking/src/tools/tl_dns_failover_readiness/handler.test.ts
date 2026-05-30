import { describe, it, expect, vi, afterEach } from "vitest";
import { dnsFailoverReadinessHandler } from "./handler.js";

vi.mock("@aws-sdk/client-route-53", () => ({
  Route53Client: vi.fn(function() {}),
  ListResourceRecordSetsCommand: vi.fn(function() {}),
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

describe("dnsFailoverReadinessHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns failover records", async () => {
    const ctx = makeCtx();
    ctx.provider.route53.send.mockResolvedValueOnce({
      ResourceRecordSets: [
        { Name: "api.example.com.", Type: "A", Failover: "PRIMARY", SetIdentifier: "primary" },
        { Name: "api.example.com.", Type: "A", Failover: "SECONDARY", SetIdentifier: "secondary" },
      ],
    });

    const result = await dnsFailoverReadinessHandler({ hosted_zone_id: "Z123" }, ctx);
    expect(result.content).toContain("PRIMARY");
    expect(result.content).toContain("SECONDARY");
  });

  it("throws on missing hosted_zone_id", async () => {
    const ctx = makeCtx();
    await expect(dnsFailoverReadinessHandler({}, ctx)).rejects.toThrow();
  });

  it("throws when route53 API rejects with error", async () => {
    const ctx = makeCtx();
    ctx.provider.route53.send.mockRejectedValueOnce(new Error("Network API error"));
    await expect(dnsFailoverReadinessHandler({ hosted_zone_id: "Z123" }, ctx)).rejects.toThrow();
  });
});
