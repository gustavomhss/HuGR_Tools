import { describe, it, expect, vi, afterEach } from "vitest";
import { dnsHealthCheckStatusHandler } from "./handler.js";

vi.mock("@aws-sdk/client-route-53", () => ({
  Route53Client: vi.fn(function() {}),
  ListHealthChecksCommand: vi.fn(function() {}),
  GetHealthCheckStatusCommand: vi.fn(function() {}),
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

describe("dnsHealthCheckStatusHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns health check status", async () => {
    const ctx = makeCtx();
    ctx.provider.route53.send
      .mockResolvedValueOnce({
        HealthChecks: [{ Id: "hc-123", HealthCheckConfig: { Type: "HTTPS", FullyQualifiedDomainName: "api.example.com", Port: 443, ResourcePath: "/health" } }],
      })
      .mockResolvedValueOnce({
        HealthCheckObservations: [{ Region: "us-east-1", StatusReport: { Status: "Success" } }],
      });

    const result = await dnsHealthCheckStatusHandler({}, ctx);
    expect(result.content).toContain("api.example.com");
    expect(result.content).toContain("Success");
  });

  it("throws noDataError when no checks", async () => {
    const ctx = makeCtx();
    ctx.provider.route53.send.mockResolvedValueOnce({ HealthChecks: [] });
    await expect(dnsHealthCheckStatusHandler({}, ctx)).rejects.toThrow("No data found");
  });

  it("throws when route53 API rejects with error", async () => {
    const ctx = makeCtx();
    ctx.provider.route53.send.mockRejectedValueOnce(new Error("Network API error"));
    await expect(dnsHealthCheckStatusHandler({}, ctx)).rejects.toThrow();
  });
});
