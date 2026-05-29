import { describe, it, expect, vi, afterEach } from "vitest";
import { bucketCorsHandler } from "./handler.js";

vi.mock("@aws-sdk/client-s3", () => ({
  S3Client: vi.fn(function() {}),
  GetBucketCorsCommand: vi.fn(function() {}),
}));

function makeCtx() {
  return { provider: { s3: { send: vi.fn() } }, user: { id: "test", tier: "enterprise" } } as any;
}

describe("bucketCorsHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns CORS rules", async () => {
    const ctx = makeCtx();
    ctx.provider.s3.send.mockResolvedValueOnce({
      CORSRules: [
        { AllowedOrigins: ["https://example.com"], AllowedMethods: ["GET", "HEAD"], AllowedHeaders: ["*"], MaxAgeSeconds: 3600 },
      ],
    });

    const result = await bucketCorsHandler({ bucket: "my-bucket" }, ctx);
    expect(result.content).toContain("example.com");
    expect(result.content).toContain("GET");
  });

  it("flags wildcard origins", async () => {
    const ctx = makeCtx();
    ctx.provider.s3.send.mockResolvedValueOnce({
      CORSRules: [
        { AllowedOrigins: ["*"], AllowedMethods: ["GET"], AllowedHeaders: ["*"], MaxAgeSeconds: 0 },
      ],
    });

    const result = await bucketCorsHandler({ bucket: "my-bucket" }, ctx);
    expect(result.content).toContain("WARNING");
  });

  it("handles no CORS config", async () => {
    const ctx = makeCtx();
    const noConfig = new Error("NoSuchCORSConfiguration");
    noConfig.name = "NoSuchCORSConfiguration";
    ctx.provider.s3.send.mockRejectedValueOnce(noConfig);

    const result = await bucketCorsHandler({ bucket: "my-bucket" }, ctx);
    expect(result.content).toContain("No CORS configuration");
  });
});
