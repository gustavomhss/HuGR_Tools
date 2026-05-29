import { describe, it, expect, vi, afterEach } from "vitest";
import { bucketAclHandler } from "./handler.js";

vi.mock("@aws-sdk/client-s3", () => ({
  S3Client: vi.fn(function() {}),
  GetBucketAclCommand: vi.fn(function() {}),
}));

function makeCtx() {
  return { provider: { s3: { send: vi.fn() } }, user: { id: "test", tier: "enterprise" } } as any;
}

describe("bucketAclHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns ACL grants", async () => {
    const ctx = makeCtx();
    ctx.provider.s3.send.mockResolvedValueOnce({
      Owner: { DisplayName: "myaccount", ID: "abc123" },
      Grants: [
        { Grantee: { Type: "CanonicalUser", DisplayName: "myaccount", ID: "abc123" }, Permission: "FULL_CONTROL" },
      ],
    });

    const result = await bucketAclHandler({ bucket: "my-bucket" }, ctx);
    expect(result.content).toContain("Bucket ACL");
    expect(result.content).toContain("FULL_CONTROL");
    expect(result.content).toContain("myaccount");
  });

  it("flags public ACL grants", async () => {
    const ctx = makeCtx();
    ctx.provider.s3.send.mockResolvedValueOnce({
      Owner: { DisplayName: "myaccount", ID: "abc123" },
      Grants: [
        { Grantee: { Type: "Group", URI: "http://acs.amazonaws.com/groups/global/AllUsers" }, Permission: "READ" },
      ],
    });

    const result = await bucketAclHandler({ bucket: "public-bucket" }, ctx);
    expect(result.content).toContain("WARNING");
    expect(result.content).toContain("public access");
    expect(result.hints.some(h => h.includes("CRITICAL"))).toBe(true);
  });

  it("validates bucket is required", async () => {
    const ctx = makeCtx();
    await expect(bucketAclHandler({}, ctx)).rejects.toThrow("Bucket name");
  });
});
