import { describe, it, expect, vi, afterEach } from "vitest";
import { macieBucketInventoryHandler } from "./handler.js";
vi.mock("@aws-sdk/client-macie2", () => ({ Macie2Client: vi.fn(function () {}), DescribeBucketsCommand: vi.fn(function () {}) }));
function makeCtx() { return { provider: { detective: { send: vi.fn() }, fms: { send: vi.fn() }, macie: { send: vi.fn() }, sso: { send: vi.fn() } }, user: { id: "test", tier: "enterprise" } } as any; }
describe("macieBucketInventoryHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });
  it("returns bucket inventory with classification status", async () => {
    const ctx = makeCtx();
    ctx.provider.macie.send.mockResolvedValueOnce({ buckets: [
      { bucketName: "prod-data", classifiableObjectCount: 1500, classifiableSizeInBytes: 2147483648, publicAccess: { effectivePermission: "NOT_PUBLIC" }, serverSideEncryption: { type: "aws:kms" }, sharedAccess: "NOT_SHARED" },
      { bucketName: "public-assets", classifiableObjectCount: 200, classifiableSizeInBytes: 524288000, publicAccess: { effectivePermission: "PUBLIC" }, serverSideEncryption: { type: "NONE" }, sharedAccess: "EXTERNAL" },
    ] });
    const result = await macieBucketInventoryHandler({}, ctx);
    expect(result.content).toContain("prod-data");
    expect(result.content).toContain("public-assets");
    expect(result.content).toContain("PUBLIC");
    expect(result.content).toContain("Public buckets: 1");
    expect(result.content).toContain("Unencrypted: 1");
  });
  it("throws noDataError when no buckets", async () => {
    const ctx = makeCtx();
    ctx.provider.macie.send.mockResolvedValueOnce({ buckets: [] });
    await expect(macieBucketInventoryHandler({}, ctx)).rejects.toThrow("No data found");
  });
});
