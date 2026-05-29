import { describe, it, expect, vi, afterEach } from "vitest";
import { accessKeyRotationCheckHandler } from "./handler.js";

vi.mock("@aws-sdk/client-iam", () => ({
  IAMClient: vi.fn(function() {}),
  ListUsersCommand: vi.fn(function() {}),
  ListAccessKeysCommand: vi.fn(function() {}),
  GetAccessKeyLastUsedCommand: vi.fn(function() {}),
}));

function makeCtx() {
  return { provider: { iam: { send: vi.fn() } }, user: { id: "test", tier: "enterprise" } } as any;
}

describe("accessKeyRotationCheckHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("detects overdue and unused keys", async () => {
    const ctx = makeCtx();
    const oldDate = new Date(Date.now() - 120 * 24 * 60 * 60 * 1000);
    const recentDate = new Date(Date.now() - 10 * 24 * 60 * 60 * 1000);

    ctx.provider.iam.send
      .mockResolvedValueOnce({ Users: [{ UserName: "alice" }, { UserName: "bob" }] })
      // alice keys
      .mockResolvedValueOnce({ AccessKeyMetadata: [{ AccessKeyId: "AKIA1OLD", Status: "Active", CreateDate: oldDate }] })
      // alice key last used
      .mockResolvedValueOnce({ AccessKeyLastUsed: { LastUsedDate: null } })
      // bob keys
      .mockResolvedValueOnce({ AccessKeyMetadata: [{ AccessKeyId: "AKIA2NEW", Status: "Active", CreateDate: recentDate }] })
      // bob key last used
      .mockResolvedValueOnce({ AccessKeyLastUsed: { LastUsedDate: new Date() } });

    const result = await accessKeyRotationCheckHandler({}, ctx);
    expect(result.content).toContain("Rotation Check");
    expect(result.content).toContain("OVERDUE");
    expect(result.content).toContain("alice");
    expect(result.hints.length).toBeGreaterThan(0);
  });

  it("throws noDataError when no users", async () => {
    const ctx = makeCtx();
    ctx.provider.iam.send.mockResolvedValueOnce({ Users: [] });

    await expect(accessKeyRotationCheckHandler({}, ctx)).rejects.toThrow("No data found");
  });
});
