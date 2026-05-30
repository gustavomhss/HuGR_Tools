import { describe, it, expect, vi, afterEach } from "vitest";
import { cdnOriginShieldReviewHandler } from "./handler.js";

vi.mock("@aws-sdk/client-cloudfront", () => ({
  CloudFrontClient: vi.fn(function() {}),
  GetDistributionCommand: vi.fn(function() {}),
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

describe("cdnOriginShieldReviewHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns origin shield details", async () => {
    const ctx = makeCtx();
    ctx.provider.cloudfront.send.mockResolvedValueOnce({
      Distribution: {
        Id: "E123ABC", Status: "Deployed",
        DistributionConfig: {
          Origins: {
            Items: [{ Id: "S3-origin", DomainName: "mybucket.s3.amazonaws.com", OriginShield: { Enabled: true, OriginShieldRegion: "us-east-1" } }],
            Quantity: 1,
          },
          Enabled: true,
          DefaultCacheBehavior: { ViewerProtocolPolicy: "https-only", TargetOriginId: "S3-origin" },
          CallerReference: "ref",
          Comment: "",
        },
      },
    });

    const result = await cdnOriginShieldReviewHandler({ distribution_id: "E123ABC" }, ctx);
    expect(result.content).toContain("Origin Shield");
    expect(result.content).toContain("us-east-1");
  });

  it("throws on missing distribution_id", async () => {
    const ctx = makeCtx();
    await expect(cdnOriginShieldReviewHandler({}, ctx)).rejects.toThrow();
  });

  it("throws when cloudfront API rejects with error", async () => {
    const ctx = makeCtx();
    ctx.provider.cloudfront.send.mockRejectedValueOnce(new Error("Network API error"));
    await expect(cdnOriginShieldReviewHandler({ distribution_id: "E123ABC" }, ctx)).rejects.toThrow();
  });
});
