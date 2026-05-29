import { describe, it, expect, vi, afterEach } from "vitest";
import { publicAccessBlockHandler } from "./handler.js";

vi.mock("@aws-sdk/client-s3", () => ({
  S3Client: vi.fn(function() {}),
  GetPublicAccessBlockCommand: vi.fn(function() {}),
}));

function makeCtx() {
  return { provider: { s3: { send: vi.fn() } }, user: { id: "test", tier: "enterprise" } } as any;
}

describe("publicAccessBlockHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns all blocked config", async () => {
    const ctx = makeCtx();
    ctx.provider.s3.send.mockResolvedValueOnce({
      PublicAccessBlockConfiguration: {
        BlockPublicAcls: true,
        IgnorePublicAcls: true,
        BlockPublicPolicy: true,
        RestrictPublicBuckets: true,
      },
    });

    const result = await publicAccessBlockHandler({ bucket: "my-bucket" }, ctx);
    expect(result.content).toContain("BlockPublicAcls: ON");
    expect(result.content).toContain("All public access protections are ENABLED");
  });

  it("warns on partially disabled", async () => {
    const ctx = makeCtx();
    ctx.provider.s3.send.mockResolvedValueOnce({
      PublicAccessBlockConfiguration: {
        BlockPublicAcls: true,
        IgnorePublicAcls: false,
        BlockPublicPolicy: true,
        RestrictPublicBuckets: false,
      },
    });

    const result = await publicAccessBlockHandler({ bucket: "my-bucket" }, ctx);
    expect(result.content).toContain("IgnorePublicAcls: OFF");
    expect(result.content).toContain("2 of 4");
    expect(result.content).toContain("WARNING");
  });

  it("handles no public access block config", async () => {
    const ctx = makeCtx();
    const noConfig = new Error("NoSuchPublicAccessBlockConfiguration");
    noConfig.name = "NoSuchPublicAccessBlockConfiguration";
    ctx.provider.s3.send.mockRejectedValueOnce(noConfig);

    const result = await publicAccessBlockHandler({ bucket: "my-bucket" }, ctx);
    expect(result.content).toContain("CRITICAL");
    expect(result.content).toContain("NO public access protections");
  });
});
