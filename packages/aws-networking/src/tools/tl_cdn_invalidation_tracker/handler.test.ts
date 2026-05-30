import { describe, it, expect, vi, afterEach } from "vitest";
import { cdnInvalidationTrackerHandler } from "./handler.js";

vi.mock("@aws-sdk/client-cloudfront", () => ({
  CloudFrontClient: vi.fn(function() {}),
  ListInvalidationsCommand: vi.fn(function() {}),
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

describe("cdnInvalidationTrackerHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns invalidation list", async () => {
    const ctx = makeCtx();
    ctx.provider.cloudfront.send.mockResolvedValueOnce({
      InvalidationList: {
        Items: [{ Id: "INV123", CreateTime: new Date("2026-01-01"), Status: "Completed" }],
        Quantity: 1,
      },
    });

    const result = await cdnInvalidationTrackerHandler({ distribution_id: "E123" }, ctx);
    expect(result.content).toContain("INV123");
    expect(result.content).toContain("Completed");
  });

  it("throws on missing distribution_id", async () => {
    const ctx = makeCtx();
    await expect(cdnInvalidationTrackerHandler({}, ctx)).rejects.toThrow();
  });

  it("throws when cloudfront API rejects with error", async () => {
    const ctx = makeCtx();
    ctx.provider.cloudfront.send.mockRejectedValueOnce(new Error("Network API error"));
    await expect(cdnInvalidationTrackerHandler({ distribution_id: "E123" }, ctx)).rejects.toThrow();
  });
});
