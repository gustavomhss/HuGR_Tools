import { describe, it, expect, vi, afterEach } from "vitest";
import { iamUserDetailHandler } from "./handler.js";

vi.mock("@aws-sdk/client-iam", () => ({
  IAMClient: vi.fn(function() {}),
  GetUserCommand: vi.fn(function() {}),
  ListUserPoliciesCommand: vi.fn(function() {}),
  ListAttachedUserPoliciesCommand: vi.fn(function() {}),
  ListAccessKeysCommand: vi.fn(function() {}),
  ListMFADevicesCommand: vi.fn(function() {}),
  ListGroupsForUserCommand: vi.fn(function() {}),
}));

function makeCtx() {
  return { provider: { iam: { send: vi.fn() } }, user: { id: "test", tier: "enterprise" } } as any;
}

describe("iamUserDetailHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns full user detail", async () => {
    const ctx = makeCtx();
    ctx.provider.iam.send
      .mockResolvedValueOnce({ User: { UserName: "alice", UserId: "AIDA1", Arn: "arn:aws:iam::123:user/alice", Path: "/", CreateDate: new Date("2024-01-01") } })
      .mockResolvedValueOnce({ PolicyNames: ["inline-policy"] })
      .mockResolvedValueOnce({ AttachedPolicies: [{ PolicyName: "ReadOnlyAccess", PolicyArn: "arn:aws:iam::aws:policy/ReadOnlyAccess" }] })
      .mockResolvedValueOnce({ AccessKeyMetadata: [{ AccessKeyId: "AKIA1234", Status: "Active", CreateDate: new Date("2024-06-01") }] })
      .mockResolvedValueOnce({ MFADevices: [{ SerialNumber: "arn:aws:iam::123:mfa/alice", EnableDate: new Date("2024-01-02") }] })
      .mockResolvedValueOnce({ Groups: [{ GroupName: "developers" }] });

    const result = await iamUserDetailHandler({ user_name: "alice" }, ctx);
    expect(result.content).toContain("alice");
    expect(result.content).toContain("inline-policy");
    expect(result.content).toContain("ReadOnlyAccess");
    expect(result.content).toContain("AKIA1234");
    expect(result.content).toContain("developers");
    expect(result.hints.length).toBeGreaterThan(0);
  });

  it("warns when no MFA", async () => {
    const ctx = makeCtx();
    ctx.provider.iam.send
      .mockResolvedValueOnce({ User: { UserName: "bob", UserId: "AIDA2", Arn: "arn:aws:iam::123:user/bob", Path: "/" } })
      .mockResolvedValueOnce({ PolicyNames: [] })
      .mockResolvedValueOnce({ AttachedPolicies: [] })
      .mockResolvedValueOnce({ AccessKeyMetadata: [] })
      .mockResolvedValueOnce({ MFADevices: [] })
      .mockResolvedValueOnce({ Groups: [] });

    const result = await iamUserDetailHandler({ user_name: "bob" }, ctx);
    expect(result.content).toContain("No MFA");
    expect(result.hints.some(h => h.includes("CRITICAL"))).toBe(true);
  });

  it("rejects empty user_name", async () => {
    const ctx = makeCtx();
    await expect(iamUserDetailHandler({ user_name: "" }, ctx)).rejects.toThrow(/required|non-empty/i);
  });
});
