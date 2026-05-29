import { describe, it, expect, vi, afterEach } from "vitest";
import { bucketSecurityAuditHandler } from "./handler.js";

vi.mock("@aws-sdk/client-s3", () => ({
  S3Client: vi.fn(function() {}),
  GetBucketPolicyCommand: vi.fn(function() {}),
  GetBucketAclCommand: vi.fn(function() {}),
  GetPublicAccessBlockCommand: vi.fn(function() {}),
  GetBucketEncryptionCommand: vi.fn(function() {}),
}));

function makeCtx() {
  return { provider: { s3: { send: vi.fn() } }, user: { id: "test", tier: "enterprise" } } as any;
}

describe("bucketSecurityAuditHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns clean audit for secure bucket", async () => {
    const ctx = makeCtx();
    ctx.provider.s3.send
      // Policy - no policy
      .mockRejectedValueOnce(Object.assign(new Error("NoSuchBucketPolicy"), { name: "NoSuchBucketPolicy" }))
      // ACL
      .mockResolvedValueOnce({
        Owner: { ID: "abc" },
        Grants: [{ Grantee: { Type: "CanonicalUser", ID: "abc" }, Permission: "FULL_CONTROL" }],
      })
      // Public Access Block
      .mockResolvedValueOnce({
        PublicAccessBlockConfiguration: {
          BlockPublicAcls: true, IgnorePublicAcls: true,
          BlockPublicPolicy: true, RestrictPublicBuckets: true,
        },
      })
      // Encryption
      .mockResolvedValueOnce({
        ServerSideEncryptionConfiguration: {
          Rules: [{ ApplyServerSideEncryptionByDefault: { SSEAlgorithm: "AES256" }, BucketKeyEnabled: true }],
        },
      });

    const result = await bucketSecurityAuditHandler({ bucket: "secure-bucket" }, ctx);
    expect(result.content).toContain("Security Audit");
    expect(result.content).toContain("CRITICAL: 0");
    expect(result.content).not.toContain("CRITICAL,");
  });

  it("flags public bucket with critical findings", async () => {
    const ctx = makeCtx();
    ctx.provider.s3.send
      // Policy - public
      .mockResolvedValueOnce({
        Policy: JSON.stringify({
          Version: "2012-10-17",
          Statement: [{ Effect: "Allow", Principal: "*", Action: "s3:GetObject", Resource: "*" }],
        }),
      })
      // ACL - public
      .mockResolvedValueOnce({
        Owner: { ID: "abc" },
        Grants: [{ Grantee: { Type: "Group", URI: "http://acs.amazonaws.com/groups/global/AllUsers" }, Permission: "READ" }],
      })
      // Public Access Block - not configured
      .mockRejectedValueOnce(Object.assign(new Error("NoSuchPublicAccessBlockConfiguration"), { name: "NoSuchPublicAccessBlockConfiguration" }))
      // Encryption - not configured
      .mockRejectedValueOnce(Object.assign(new Error("not found"), { name: "ServerSideEncryptionConfigurationNotFoundError" }));

    const result = await bucketSecurityAuditHandler({ bucket: "insecure-bucket" }, ctx);
    expect(result.content).toContain("CRITICAL");
    expect(result.hints.some(h => h.includes("CRITICAL"))).toBe(true);
  });

  it("validates bucket is required", async () => {
    const ctx = makeCtx();
    await expect(bucketSecurityAuditHandler({}, ctx)).rejects.toThrow("Bucket name");
  });
});
