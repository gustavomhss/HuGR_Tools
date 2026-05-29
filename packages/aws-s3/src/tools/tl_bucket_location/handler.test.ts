import { describe, it, expect, vi, afterEach } from "vitest";
import { bucketLocationHandler } from "./handler.js";

vi.mock("@aws-sdk/client-s3", () => ({
  S3Client: vi.fn(function() {}),
  GetBucketLocationCommand: vi.fn(function() {}),
}));

function makeCtx() {
  return { provider: { s3: { send: vi.fn() } }, user: { id: "test", tier: "enterprise" } } as any;
}

describe("bucketLocationHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns bucket region", async () => {
    const ctx = makeCtx();
    ctx.provider.s3.send.mockResolvedValueOnce({ LocationConstraint: "eu-west-1" });

    const result = await bucketLocationHandler({ bucket: "my-bucket" }, ctx);
    expect(result.content).toContain("eu-west-1");
    expect(result.content).toContain("my-bucket");
  });

  it("defaults to us-east-1 when null", async () => {
    const ctx = makeCtx();
    ctx.provider.s3.send.mockResolvedValueOnce({ LocationConstraint: null });

    const result = await bucketLocationHandler({ bucket: "my-bucket" }, ctx);
    expect(result.content).toContain("us-east-1");
  });

  it("validates bucket is required", async () => {
    const ctx = makeCtx();
    await expect(bucketLocationHandler({}, ctx)).rejects.toThrow("Bucket name");
  });
});
