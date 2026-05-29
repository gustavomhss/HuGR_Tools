import { describe, it, expect, vi, afterEach } from "vitest";
import { bucketLoggingHandler } from "./handler.js";

vi.mock("@aws-sdk/client-s3", () => ({
  S3Client: vi.fn(function() {}),
  GetBucketLoggingCommand: vi.fn(function() {}),
}));

function makeCtx() {
  return { provider: { s3: { send: vi.fn() } }, user: { id: "test", tier: "enterprise" } } as any;
}

describe("bucketLoggingHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns enabled logging", async () => {
    const ctx = makeCtx();
    ctx.provider.s3.send.mockResolvedValueOnce({
      LoggingEnabled: { TargetBucket: "logs-bucket", TargetPrefix: "s3-access/" },
    });

    const result = await bucketLoggingHandler({ bucket: "my-bucket" }, ctx);
    expect(result.content).toContain("Enabled");
    expect(result.content).toContain("logs-bucket");
    expect(result.content).toContain("s3-access/");
  });

  it("flags disabled logging", async () => {
    const ctx = makeCtx();
    ctx.provider.s3.send.mockResolvedValueOnce({});

    const result = await bucketLoggingHandler({ bucket: "my-bucket" }, ctx);
    expect(result.content).toContain("Disabled");
    expect(result.content).toContain("WARNING");
  });
});
