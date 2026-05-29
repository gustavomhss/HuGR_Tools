import { describe, it, expect, vi, afterEach } from "vitest";
import { bucketTaggingHandler } from "./handler.js";

vi.mock("@aws-sdk/client-s3", () => ({
  S3Client: vi.fn(function() {}),
  GetBucketTaggingCommand: vi.fn(function() {}),
}));

function makeCtx() {
  return { provider: { s3: { send: vi.fn() } }, user: { id: "test", tier: "enterprise" } } as any;
}

describe("bucketTaggingHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns bucket tags", async () => {
    const ctx = makeCtx();
    ctx.provider.s3.send.mockResolvedValueOnce({
      TagSet: [
        { Key: "Environment", Value: "production" },
        { Key: "Team", Value: "platform" },
      ],
    });

    const result = await bucketTaggingHandler({ bucket: "my-bucket" }, ctx);
    expect(result.content).toContain("Environment");
    expect(result.content).toContain("production");
    expect(result.content).toContain("Tags: 2");
  });

  it("handles no tags", async () => {
    const ctx = makeCtx();
    const noTags = new Error("NoSuchTagSet");
    noTags.name = "NoSuchTagSet";
    ctx.provider.s3.send.mockRejectedValueOnce(noTags);

    const result = await bucketTaggingHandler({ bucket: "my-bucket" }, ctx);
    expect(result.content).toContain("No tags configured");
  });
});
