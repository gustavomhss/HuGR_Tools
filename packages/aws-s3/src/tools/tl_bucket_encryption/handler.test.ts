import { describe, it, expect, vi, afterEach } from "vitest";
import { bucketEncryptionHandler } from "./handler.js";

vi.mock("@aws-sdk/client-s3", () => ({
  S3Client: vi.fn(function() {}),
  GetBucketEncryptionCommand: vi.fn(function() {}),
}));

function makeCtx() {
  return { provider: { s3: { send: vi.fn() } }, user: { id: "test", tier: "enterprise" } } as any;
}

describe("bucketEncryptionHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns encryption config with SSE-S3", async () => {
    const ctx = makeCtx();
    ctx.provider.s3.send.mockResolvedValueOnce({
      ServerSideEncryptionConfiguration: {
        Rules: [{ ApplyServerSideEncryptionByDefault: { SSEAlgorithm: "AES256" }, BucketKeyEnabled: false }],
      },
    });

    const result = await bucketEncryptionHandler({ bucket: "my-bucket" }, ctx);
    expect(result.content).toContain("AES256");
    expect(result.content).toContain("Bucket Key Enabled: no");
  });

  it("returns encryption config with SSE-KMS", async () => {
    const ctx = makeCtx();
    ctx.provider.s3.send.mockResolvedValueOnce({
      ServerSideEncryptionConfiguration: {
        Rules: [{
          ApplyServerSideEncryptionByDefault: {
            SSEAlgorithm: "aws:kms",
            KMSMasterKeyID: "arn:aws:kms:us-east-1:123:key/abc",
          },
          BucketKeyEnabled: true,
        }],
      },
    });

    const result = await bucketEncryptionHandler({ bucket: "my-bucket" }, ctx);
    expect(result.content).toContain("aws:kms");
    expect(result.content).toContain("KMS Key");
    expect(result.content).toContain("Bucket Key Enabled: yes");
  });

  it("handles no encryption config", async () => {
    const ctx = makeCtx();
    const noConfig = new Error("encryption configuration was not found");
    noConfig.name = "ServerSideEncryptionConfigurationNotFoundError";
    ctx.provider.s3.send.mockRejectedValueOnce(noConfig);

    const result = await bucketEncryptionHandler({ bucket: "my-bucket" }, ctx);
    expect(result.content).toContain("No server-side encryption");
    expect(result.hints.some(h => h.includes("CRITICAL"))).toBe(true);
  });
});
