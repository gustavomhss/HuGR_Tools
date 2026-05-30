import { describe, it, expect, vi, afterEach } from "vitest";
import { auditTrailHealthHandler } from "./handler.js";

vi.mock("@aws-sdk/client-cloudtrail", () => ({
  CloudTrailClient: vi.fn(function () {}),
  DescribeTrailsCommand: vi.fn(function () {}),
  GetTrailStatusCommand: vi.fn(function () {}),
}));

function makeCtx() {
  return {
    provider: { cloudtrail: { send: vi.fn() }, config: { send: vi.fn() } },
    user: { id: "test", tier: "enterprise" },
  } as any;
}

describe("auditTrailHealthHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns health for active trail", async () => {
    const ctx = makeCtx();
    ctx.provider.cloudtrail.send
      .mockResolvedValueOnce({
        trailList: [{
          Name: "main-trail", HomeRegion: "us-east-1", IsMultiRegionTrail: true,
          S3BucketName: "audit-logs", LogFileValidationEnabled: true,
        }],
      })
      .mockResolvedValueOnce({
        IsLogging: true,
        LatestDeliveryTime: new Date("2026-01-01"),
        StartLoggingTime: new Date("2025-01-01"),
      });

    const result = await auditTrailHealthHandler({ trail_name: "main-trail" }, ctx);

    expect(result.content).toContain("main-trail");
    expect(result.content).toContain("ACTIVE");
    expect(result.content).toContain("GOOD");
  });

  it("throws on missing trail_name", async () => {
    const ctx = makeCtx();
    await expect(auditTrailHealthHandler({}, ctx)).rejects.toThrow();
  });

  it("throws when cloudtrail API rejects with error", async () => {
    const ctx = makeCtx();
    ctx.provider.cloudtrail.send.mockRejectedValueOnce(new Error("Config service error"));
    await expect(auditTrailHealthHandler({ trail_name: "main-trail" }, ctx)).rejects.toThrow();
  });
});
