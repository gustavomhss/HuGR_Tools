import { describe, it, expect, vi, afterEach } from "vitest";
import { dnsZoneAuditHandler } from "./handler.js";

vi.mock("@aws-sdk/client-route-53", () => ({
  Route53Client: vi.fn(function() {}),
  ListHostedZonesCommand: vi.fn(function() {}),
  GetHostedZoneCommand: vi.fn(function() {}),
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

describe("dnsZoneAuditHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns zone audit for happy path", async () => {
    const ctx = makeCtx();
    ctx.provider.route53.send
      .mockResolvedValueOnce({
        HostedZones: [{ Id: "/hostedzone/Z123", Name: "example.com.", Config: { PrivateZone: false }, ResourceRecordSetCount: 42 }],
      })
      .mockResolvedValueOnce({
        DelegationSet: { NameServers: ["ns-1.awsdns-01.com"] },
      });

    const result = await dnsZoneAuditHandler({}, ctx);
    expect(result.content).toContain("example.com");
    expect(result.content).toContain("42");
  });

  it("throws noDataError when no zones", async () => {
    const ctx = makeCtx();
    ctx.provider.route53.send.mockResolvedValueOnce({ HostedZones: [] });
    await expect(dnsZoneAuditHandler({}, ctx)).rejects.toThrow("No data found");
  });

  it("throws when route53 API rejects with error", async () => {
    const ctx = makeCtx();
    ctx.provider.route53.send.mockRejectedValueOnce(new Error("Network API error"));
    await expect(dnsZoneAuditHandler({}, ctx)).rejects.toThrow();
  });
});
