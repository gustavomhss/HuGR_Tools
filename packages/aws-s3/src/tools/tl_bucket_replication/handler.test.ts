import { describe, it, expect, vi, afterEach } from "vitest";
import { bucketReplicationHandler } from "./handler.js";

vi.mock("@aws-sdk/client-s3", () => ({
  S3Client: vi.fn(function() {}),
  GetBucketReplicationCommand: vi.fn(function() {}),
}));

function makeCtx() {
  return { provider: { s3: { send: vi.fn() } }, user: { id: "test", tier: "enterprise" } } as any;
}

describe("bucketReplicationHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns replication rules", async () => {
    const ctx = makeCtx();
    ctx.provider.s3.send.mockResolvedValueOnce({
      ReplicationConfiguration: {
        Role: "arn:aws:iam::123:role/replication-role",
        Rules: [
          {
            ID: "crr-rule",
            Status: "Enabled",
            Filter: { Prefix: "" },
            Destination: { Bucket: "arn:aws:s3:::dest-bucket", StorageClass: "STANDARD" },
          },
        ],
      },
    });

    const result = await bucketReplicationHandler({ bucket: "my-bucket" }, ctx);
    expect(result.content).toContain("crr-rule");
    expect(result.content).toContain("dest-bucket");
    expect(result.content).toContain("Enabled");
  });

  it("handles no replication config", async () => {
    const ctx = makeCtx();
    const noConfig = new Error("ReplicationConfigurationNotFoundError");
    noConfig.name = "ReplicationConfigurationNotFoundError";
    ctx.provider.s3.send.mockRejectedValueOnce(noConfig);

    const result = await bucketReplicationHandler({ bucket: "my-bucket" }, ctx);
    expect(result.content).toContain("No replication configuration");
  });
});
