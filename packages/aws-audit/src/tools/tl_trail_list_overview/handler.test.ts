import { describe, it, expect, vi, afterEach } from "vitest";
import { trailListOverviewHandler } from "./handler.js";

vi.mock("@aws-sdk/client-cloudtrail", () => ({
  CloudTrailClient: vi.fn(function () {}),
  DescribeTrailsCommand: vi.fn(function () {}),
}));

function makeCtx() {
  return {
    provider: { cloudtrail: { send: vi.fn() }, config: { send: vi.fn() } },
    user: { id: "test", tier: "enterprise" },
  } as any;
}

describe("trailListOverviewHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns formatted trail list", async () => {
    const ctx = makeCtx();
    ctx.provider.cloudtrail.send.mockResolvedValueOnce({
      trailList: [{
        Name: "my-trail", HomeRegion: "us-east-1", IsMultiRegionTrail: true,
        IsOrganizationTrail: false, S3BucketName: "my-bucket", LogFileValidationEnabled: true,
      }],
    });

    const result = await trailListOverviewHandler({}, ctx);

    expect(result.content).toContain("my-trail");
    expect(result.content).toContain("us-east-1");
  });

  it("throws noDataError when no trails", async () => {
    const ctx = makeCtx();
    ctx.provider.cloudtrail.send.mockResolvedValueOnce({ trailList: [] });

    await expect(trailListOverviewHandler({}, ctx)).rejects.toThrow("No data found");
  });

  it("throws when cloudtrail API rejects with error", async () => {
    const ctx = makeCtx();
    ctx.provider.cloudtrail.send.mockRejectedValueOnce(new Error("Config service error"));
    await expect(trailListOverviewHandler({}, ctx)).rejects.toThrow();
  });
});
