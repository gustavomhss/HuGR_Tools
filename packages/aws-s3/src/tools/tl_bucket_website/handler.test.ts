import { describe, it, expect, vi, afterEach } from "vitest";
import { bucketWebsiteHandler } from "./handler.js";

vi.mock("@aws-sdk/client-s3", () => ({
  S3Client: vi.fn(function() {}),
  GetBucketWebsiteCommand: vi.fn(function() {}),
}));

function makeCtx() {
  return { provider: { s3: { send: vi.fn() } }, user: { id: "test", tier: "enterprise" } } as any;
}

describe("bucketWebsiteHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns website config", async () => {
    const ctx = makeCtx();
    ctx.provider.s3.send.mockResolvedValueOnce({
      IndexDocument: { Suffix: "index.html" },
      ErrorDocument: { Key: "error.html" },
    });

    const result = await bucketWebsiteHandler({ bucket: "my-bucket" }, ctx);
    expect(result.content).toContain("index.html");
    expect(result.content).toContain("error.html");
  });

  it("returns redirect config", async () => {
    const ctx = makeCtx();
    ctx.provider.s3.send.mockResolvedValueOnce({
      RedirectAllRequestsTo: { HostName: "www.example.com", Protocol: "https" },
    });

    const result = await bucketWebsiteHandler({ bucket: "redirect-bucket" }, ctx);
    expect(result.content).toContain("www.example.com");
    expect(result.content).toContain("https");
  });

  it("handles no website config", async () => {
    const ctx = makeCtx();
    const noConfig = new Error("NoSuchWebsiteConfiguration");
    noConfig.name = "NoSuchWebsiteConfiguration";
    ctx.provider.s3.send.mockRejectedValueOnce(noConfig);

    const result = await bucketWebsiteHandler({ bucket: "my-bucket" }, ctx);
    expect(result.content).toContain("No static website hosting");
  });
});
