import { describe, it, expect, vi, afterEach } from "vitest";
import { iamAccountSummaryHandler } from "./handler.js";

vi.mock("@aws-sdk/client-iam", () => ({
  IAMClient: vi.fn(function() {}),
  GetAccountSummaryCommand: vi.fn(function() {}),
}));

function makeCtx() {
  return { provider: { iam: { send: vi.fn() } }, user: { id: "test", tier: "enterprise" } } as any;
}

describe("iamAccountSummaryHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns account summary with security posture", async () => {
    const ctx = makeCtx();
    ctx.provider.iam.send.mockResolvedValueOnce({
      SummaryMap: {
        Users: 10, Groups: 3, Roles: 25, Policies: 15,
        MFADevices: 8, MFADevicesInUse: 8,
        AccountMFAEnabled: 1, AccountAccessKeysPresent: 0,
        UsersQuota: 5000, RolesQuota: 1000, PoliciesQuota: 1500, GroupsQuota: 300,
        InstanceProfiles: 5, ServerCertificates: 0,
        AccountSigningCertificatesPresent: 0,
      },
    });

    const result = await iamAccountSummaryHandler({}, ctx);
    expect(result.content).toContain("Account Summary");
    expect(result.content).toContain("Root account MFA: ENABLED");
    expect(result.content).toContain("Root access keys: NONE");
    expect(result.content).toContain("Users: 10");
    expect(result.content).toContain("MFA coverage: 80%");
    expect(result.hints.length).toBeGreaterThan(0);
  });

  it("flags disabled root MFA and root keys", async () => {
    const ctx = makeCtx();
    ctx.provider.iam.send.mockResolvedValueOnce({
      SummaryMap: {
        Users: 5, Groups: 1, Roles: 10, Policies: 5,
        MFADevices: 1, MFADevicesInUse: 1,
        AccountMFAEnabled: 0, AccountAccessKeysPresent: 2,
        UsersQuota: 5000, RolesQuota: 1000, PoliciesQuota: 1500, GroupsQuota: 300,
      },
    });

    const result = await iamAccountSummaryHandler({}, ctx);
    expect(result.content).toContain("DISABLED");
    expect(result.content).toContain("PRESENT");
    expect(result.hints.some(h => h.includes("CRITICAL"))).toBe(true);
    expect(result.hints.some(h => h.includes("Root account has access keys"))).toBe(true);
  });

  it("throws noDataError on empty summary", async () => {
    const ctx = makeCtx();
    ctx.provider.iam.send.mockResolvedValueOnce({ SummaryMap: {} });

    await expect(iamAccountSummaryHandler({}, ctx)).rejects.toThrow("No data found");
  });
});
