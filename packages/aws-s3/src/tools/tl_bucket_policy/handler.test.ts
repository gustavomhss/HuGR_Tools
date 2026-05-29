import { describe, it, expect, vi, afterEach } from "vitest";
import { bucketPolicyHandler } from "./handler.js";

vi.mock("@aws-sdk/client-s3", () => ({
  S3Client: vi.fn(function() {}),
  GetBucketPolicyCommand: vi.fn(function() {}),
}));

function makeCtx() {
  return { provider: { s3: { send: vi.fn() } }, user: { id: "test", tier: "enterprise" } } as any;
}

describe("bucketPolicyHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns policy statements", async () => {
    const ctx = makeCtx();
    ctx.provider.s3.send.mockResolvedValueOnce({
      Policy: JSON.stringify({
        Version: "2012-10-17",
        Statement: [
          { Effect: "Allow", Principal: { AWS: "arn:aws:iam::123456:root" }, Action: "s3:GetObject", Resource: "arn:aws:s3:::my-bucket/*" },
        ],
      }),
    });

    const result = await bucketPolicyHandler({ bucket: "my-bucket" }, ctx);
    expect(result.content).toContain("Bucket Policy");
    expect(result.content).toContain("Statements: 1");
    expect(result.content).toContain("Allow");
  });

  it("flags public access statements", async () => {
    const ctx = makeCtx();
    ctx.provider.s3.send.mockResolvedValueOnce({
      Policy: JSON.stringify({
        Version: "2012-10-17",
        Statement: [
          { Effect: "Allow", Principal: "*", Action: "s3:GetObject", Resource: "arn:aws:s3:::public-bucket/*" },
        ],
      }),
    });

    const result = await bucketPolicyHandler({ bucket: "public-bucket" }, ctx);
    expect(result.content).toContain("WARNING");
    expect(result.content).toContain("public access");
    expect(result.hints.some(h => h.includes("CRITICAL"))).toBe(true);
  });

  it("handles no policy gracefully", async () => {
    const ctx = makeCtx();
    const noPolicy = new Error("NoSuchBucketPolicy");
    noPolicy.name = "NoSuchBucketPolicy";
    ctx.provider.s3.send.mockRejectedValueOnce(noPolicy);

    const result = await bucketPolicyHandler({ bucket: "no-policy-bucket" }, ctx);
    expect(result.content).toContain("No bucket policy");
  });

  it("validates bucket is required", async () => {
    const ctx = makeCtx();
    await expect(bucketPolicyHandler({}, ctx)).rejects.toThrow("Bucket name");
  });
});
