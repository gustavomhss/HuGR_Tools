import { describe, it, expect, vi, afterEach } from "vitest";
import { iamUserRiskAuditHandler } from "./handler.js";

vi.mock("@aws-sdk/client-iam", () => ({
  IAMClient: vi.fn(function() {}),
  ListUsersCommand: vi.fn(function() {}),
  ListAccessKeysCommand: vi.fn(function() {}),
  GetAccessKeyLastUsedCommand: vi.fn(function() {}),
  ListMFADevicesCommand: vi.fn(function() {}),
}));

function makeCtx() {
  return { provider: { iam: { send: vi.fn() } }, user: { id: "test", tier: "enterprise" } } as any;
}

describe("iamUserRiskAuditHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns risk audit with findings", async () => {
    const ctx = makeCtx();
    const oldDate = new Date(Date.now() - 120 * 24 * 60 * 60 * 1000); // 120 days ago

    ctx.provider.iam.send
      // ListUsers
      .mockResolvedValueOnce({
        Users: [
          { UserName: "risky-alice" },
          { UserName: "safe-bob" },
        ],
      })
      // risky-alice: keys + mfa
      .mockResolvedValueOnce({ AccessKeyMetadata: [{ AccessKeyId: "AKIA1", Status: "Active", CreateDate: oldDate }] })
      .mockResolvedValueOnce({ MFADevices: [] })
      // risky-alice: key last used
      .mockResolvedValueOnce({ AccessKeyLastUsed: { LastUsedDate: null } })
      // safe-bob: keys + mfa
      .mockResolvedValueOnce({ AccessKeyMetadata: [{ AccessKeyId: "AKIA2", Status: "Active", CreateDate: new Date() }] })
      .mockResolvedValueOnce({ MFADevices: [{ SerialNumber: "arn:mfa/bob" }] })
      // safe-bob: key last used
      .mockResolvedValueOnce({ AccessKeyLastUsed: { LastUsedDate: new Date() } });

    const result = await iamUserRiskAuditHandler({}, ctx);
    expect(result.content).toContain("User Risk Audit");
    expect(result.content).toContain("risky-alice");
    expect(result.content).toContain("CRITICAL");
    expect(result.content).toContain("safe-bob");
    expect(result.hints.some(h => h.includes("CRITICAL"))).toBe(true);
  });

  it("throws noDataError when no users", async () => {
    const ctx = makeCtx();
    ctx.provider.iam.send.mockResolvedValueOnce({ Users: [] });

    await expect(iamUserRiskAuditHandler({}, ctx)).rejects.toThrow("No data found");
  });
});
