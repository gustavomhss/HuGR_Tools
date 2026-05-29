import { describe, it, expect, vi, afterEach } from "vitest";
import { bucketLifecycleHandler } from "./handler.js";

vi.mock("@aws-sdk/client-s3", () => ({
  S3Client: vi.fn(function() {}),
  GetBucketLifecycleConfigurationCommand: vi.fn(function() {}),
}));

function makeCtx() {
  return { provider: { s3: { send: vi.fn() } }, user: { id: "test", tier: "enterprise" } } as any;
}

describe("bucketLifecycleHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns lifecycle rules", async () => {
    const ctx = makeCtx();
    ctx.provider.s3.send.mockResolvedValueOnce({
      Rules: [
        {
          ID: "archive-rule",
          Status: "Enabled",
          Filter: { Prefix: "logs/" },
          Transitions: [{ Days: 30, StorageClass: "GLACIER" }],
          Expiration: { Days: 365 },
        },
      ],
    });

    const result = await bucketLifecycleHandler({ bucket: "my-bucket" }, ctx);
    expect(result.content).toContain("archive-rule");
    expect(result.content).toContain("GLACIER");
    expect(result.content).toContain("365d");
  });

  it("handles no lifecycle config", async () => {
    const ctx = makeCtx();
    const noConfig = new Error("NoSuchLifecycleConfiguration");
    noConfig.name = "NoSuchLifecycleConfiguration";
    ctx.provider.s3.send.mockRejectedValueOnce(noConfig);

    const result = await bucketLifecycleHandler({ bucket: "my-bucket" }, ctx);
    expect(result.content).toContain("No lifecycle configuration");
  });

  it("validates bucket is required", async () => {
    const ctx = makeCtx();
    await expect(bucketLifecycleHandler({}, ctx)).rejects.toThrow("Bucket name");
  });
});
