import { describe, it, expect, vi, afterEach } from "vitest";
import { iamUserListHandler } from "./handler.js";

vi.mock("@aws-sdk/client-iam", () => ({
  IAMClient: vi.fn(function() {}),
  ListUsersCommand: vi.fn(function() {}),
}));

function makeCtx() {
  return { provider: { iam: { send: vi.fn() } }, user: { id: "test", tier: "enterprise" } } as any;
}

describe("iamUserListHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns user list", async () => {
    const ctx = makeCtx();
    ctx.provider.iam.send.mockResolvedValueOnce({
      Users: [
        { UserName: "alice", UserId: "AIDA1", Path: "/", CreateDate: new Date("2024-01-01"), PasswordLastUsed: new Date("2025-03-01") },
        { UserName: "bob", UserId: "AIDA2", Path: "/engineering/", CreateDate: new Date("2024-06-15") },
      ],
    });

    const result = await iamUserListHandler({}, ctx);
    expect(result.content).toContain("alice");
    expect(result.content).toContain("bob");
    expect(result.content).toContain("IAM Users (2)");
    expect(result.hints.length).toBeGreaterThan(0);
  });

  it("throws noDataError when no users", async () => {
    const ctx = makeCtx();
    ctx.provider.iam.send.mockResolvedValueOnce({ Users: [] });

    await expect(iamUserListHandler({}, ctx)).rejects.toThrow("No data found");
  });

  it("passes path_prefix to command", async () => {
    const ctx = makeCtx();
    ctx.provider.iam.send.mockResolvedValueOnce({
      Users: [
        { UserName: "eng-user", UserId: "AIDA3", Path: "/engineering/", CreateDate: new Date("2024-01-01") },
      ],
    });

    const result = await iamUserListHandler({ path_prefix: "/engineering/" }, ctx);
    expect(result.content).toContain("eng-user");
  });

  it("paginates via Marker and emits truncation hint when cap hit", async () => {
    const ctx = makeCtx();
    const user = { UserName: "user-pg", UserId: "AIDA99", Path: "/", CreateDate: new Date("2024-01-01") };
    for (let i = 0; i < 10; i++) {
      ctx.provider.iam.send.mockResolvedValueOnce({ Users: [user], Marker: "next-page" });
    }

    const result = await iamUserListHandler({}, ctx);
    expect(ctx.provider.iam.send).toHaveBeenCalledTimes(10);
    expect(result.hints.some(h => h.includes("truncated"))).toBe(true);
  });

  it("HUGR_MAX_PAGES env overrides the default cap", async () => {
    const ctx = { ...makeCtx(), env: { HUGR_MAX_PAGES: "2" } };
    const user = { UserName: "user-env", UserId: "AIDA88", Path: "/", CreateDate: new Date("2024-01-01") };
    for (let i = 0; i < 2; i++) {
      ctx.provider.iam.send.mockResolvedValueOnce({ Users: [user], Marker: "next-page" });
    }

    await iamUserListHandler({}, ctx);
    expect(ctx.provider.iam.send).toHaveBeenCalledTimes(2);
  });
});
