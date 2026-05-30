import { describe, it, expect, vi, afterEach } from "vitest";
import { scpPolicyAuditHandler } from "./handler.js";

vi.mock("@aws-sdk/client-organizations", () => ({
  OrganizationsClient: vi.fn(function() {}),
  ListPoliciesCommand: vi.fn(function() {}),
  DescribePolicyCommand: vi.fn(function() {}),
}));

function makeCtx() {
  return { provider: { costexplorer: { send: vi.fn() }, organizations: { send: vi.fn() } }, user: { id: "test", tier: "enterprise" } } as any;
}

describe("scpPolicyAuditHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns SCP policies", async () => {
    const ctx = makeCtx();
    ctx.provider.organizations.send
      .mockResolvedValueOnce({ Policies: [
        { Id: "p-abc123", Name: "FullAWSAccess", Description: "Default SCP", AwsManaged: true },
        { Id: "p-custom1", Name: "DenyS3Delete", Description: "Prevent S3 bucket deletion", AwsManaged: false },
      ]})
      .mockResolvedValueOnce({ Policy: { PolicySummary: { Name: "FullAWSAccess" }, Content: '{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Action":"*","Resource":"*"}]}' } })
      .mockResolvedValueOnce({ Policy: { PolicySummary: { Name: "DenyS3Delete" }, Content: '{"Version":"2012-10-17","Statement":[{"Effect":"Deny","Action":"s3:DeleteBucket","Resource":"*"}]}' } });
    const result = await scpPolicyAuditHandler({}, ctx);
    expect(result.content).toContain("Service Control Policy");
    expect(result.content).toContain("FullAWSAccess");
    expect(result.content).toContain("DenyS3Delete");
  });

  it("throws noDataError when no policies", async () => {
    const ctx = makeCtx();
    ctx.provider.organizations.send.mockResolvedValueOnce({ Policies: [] });
    await expect(scpPolicyAuditHandler({}, ctx)).rejects.toThrow("No data found");
  });

  it("throws when organizations API rejects with error", async () => {
    const ctx = makeCtx();
    ctx.provider.organizations.send.mockRejectedValueOnce(new Error("Cost Explorer error"));
    await expect(scpPolicyAuditHandler({}, ctx)).rejects.toThrow();
  });
});
