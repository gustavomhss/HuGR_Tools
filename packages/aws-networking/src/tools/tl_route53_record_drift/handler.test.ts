import { describe, it, expect, vi, afterEach } from "vitest";
import { route53RecordDriftHandler } from "./handler.js";
vi.mock("@aws-sdk/client-route-53", () => ({
  Route53Client: vi.fn(function() {}),
  ListResourceRecordSetsCommand: vi.fn(function() {}),
}));
function makeCtx() {
  return { provider: { elb: { send: vi.fn() }, route53: { send: vi.fn() }, cloudfront: { send: vi.fn() }, apigateway: { send: vi.fn() } }, user: { id: "test", tier: "enterprise" } } as any;
}
describe("route53RecordDriftHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });
  it("returns record drift", async () => {
    const ctx = makeCtx();
    ctx.provider.route53.send.mockResolvedValueOnce({
      ResourceRecordSets: [
        { Name: "app.example.com.", Type: "A", TTL: 300, ResourceRecords: [{ Value: "1.2.3.4" }] },
        { Name: "old.example.com.", Type: "CNAME", TTL: 86400, ResourceRecords: [{ Value: "stale.target.com" }] },
      ],
    });
    const result = await route53RecordDriftHandler({ hosted_zone_id: "Z123" }, ctx);
    expect(result.content).toContain("app.example.com");
    expect(result.content).toContain("old.example.com");
  });
  it("throws on missing hosted_zone_id", async () => {
    const ctx = makeCtx();
    await expect(route53RecordDriftHandler({}, ctx)).rejects.toThrow();
  });

  it("throws when route53 API rejects with error", async () => {
    const ctx = makeCtx();
    ctx.provider.route53.send.mockRejectedValueOnce(new Error("Network API error"));
    await expect(route53RecordDriftHandler({ hosted_zone_id: "Z123" }, ctx)).rejects.toThrow();
  });
});
