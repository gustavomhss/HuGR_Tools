import { describe, it, expect, vi, afterEach } from "vitest";
import { cdnDistributionReviewHandler } from "./handler.js";
vi.mock("@aws-sdk/client-cloudfront", () => ({
  CloudFrontClient: vi.fn(function() {}),
  ListDistributionsCommand: vi.fn(function() {}),
}));
function makeCtx() {
  return { provider: { elb: { send: vi.fn() }, route53: { send: vi.fn() }, cloudfront: { send: vi.fn() }, apigateway: { send: vi.fn() } }, user: { id: "test", tier: "enterprise" } } as any;
}
describe("cdnDistributionReviewHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });
  it("returns distribution list", async () => {
    const ctx = makeCtx();
    ctx.provider.cloudfront.send.mockResolvedValueOnce({
      DistributionList: { Items: [{ Id: "E123ABC", DomainName: "d111.cloudfront.net", Status: "Deployed", DefaultCacheBehavior: { ViewerProtocolPolicy: "redirect-to-https" } }], Quantity: 1 },
    });
    const result = await cdnDistributionReviewHandler({}, ctx);
    expect(result.content).toContain("E123ABC");
    expect(result.content).toContain("Deployed");
    expect(result.content).toContain("redirect-to-https");
  });
  it("throws noDataError when empty", async () => {
    const ctx = makeCtx();
    ctx.provider.cloudfront.send.mockResolvedValueOnce({ DistributionList: { Items: [], Quantity: 0 } });
    await expect(cdnDistributionReviewHandler({}, ctx)).rejects.toThrow("No data found");
  });

  it("throws when cloudfront API rejects with error", async () => {
    const ctx = makeCtx();
    ctx.provider.cloudfront.send.mockRejectedValueOnce(new Error("Network API error"));
    await expect(cdnDistributionReviewHandler({}, ctx)).rejects.toThrow();
  });
});
