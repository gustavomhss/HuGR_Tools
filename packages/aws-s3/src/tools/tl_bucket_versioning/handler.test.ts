import { describe, it, expect, vi, afterEach } from "vitest";
import { bucketVersioningHandler } from "./handler.js";

vi.mock("@aws-sdk/client-s3", () => ({
  S3Client: vi.fn(function() {}),
  GetBucketVersioningCommand: vi.fn(function() {}),
}));

function makeCtx() {
  return { provider: { s3: { send: vi.fn() } }, user: { id: "test", tier: "enterprise" } } as any;
}

describe("bucketVersioningHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns enabled versioning", async () => {
    const ctx = makeCtx();
    ctx.provider.s3.send.mockResolvedValueOnce({ Status: "Enabled", MFADelete: "Disabled" });

    const result = await bucketVersioningHandler({ bucket: "my-bucket" }, ctx);
    expect(result.content).toContain("Status: Enabled");
    expect(result.content).toContain("MFA Delete: Disabled");
  });

  it("warns when versioning not enabled", async () => {
    const ctx = makeCtx();
    ctx.provider.s3.send.mockResolvedValueOnce({});

    const result = await bucketVersioningHandler({ bucket: "my-bucket" }, ctx);
    expect(result.content).toContain("Not enabled");
    expect(result.content).toContain("WARNING");
  });

  it("validates bucket is required", async () => {
    const ctx = makeCtx();
    await expect(bucketVersioningHandler({}, ctx)).rejects.toThrow("Bucket name");
  });
});
