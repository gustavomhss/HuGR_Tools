import { describe, it, expect, vi, afterEach } from "vitest";
import { iamGroupListHandler } from "./handler.js";

vi.mock("@aws-sdk/client-iam", () => ({
  IAMClient: vi.fn(function() {}),
  ListGroupsCommand: vi.fn(function() {}),
}));

function makeCtx() {
  return { provider: { iam: { send: vi.fn() } }, user: { id: "test", tier: "enterprise" } } as any;
}

describe("iamGroupListHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns group list", async () => {
    const ctx = makeCtx();
    ctx.provider.iam.send.mockResolvedValueOnce({
      Groups: [
        { GroupName: "admins", GroupId: "AGPA1", Path: "/", CreateDate: new Date("2024-01-01"), Arn: "arn:aws:iam::123:group/admins" },
        { GroupName: "developers", GroupId: "AGPA2", Path: "/", CreateDate: new Date("2024-02-01"), Arn: "arn:aws:iam::123:group/developers" },
      ],
    });

    const result = await iamGroupListHandler({}, ctx);
    expect(result.content).toContain("admins");
    expect(result.content).toContain("developers");
    expect(result.content).toContain("IAM Groups (2)");
    expect(result.hints.length).toBeGreaterThan(0);
  });

  it("throws noDataError when no groups", async () => {
    const ctx = makeCtx();
    ctx.provider.iam.send.mockResolvedValueOnce({ Groups: [] });

    await expect(iamGroupListHandler({}, ctx)).rejects.toThrow("No data found");
  });

  it("paginates via Marker and emits truncation hint when cap hit", async () => {
    const ctx = makeCtx();
    const group = { GroupName: "grp-pg", GroupId: "AGPA99", Path: "/", CreateDate: new Date("2024-01-01"), Arn: "arn:aws:iam::123:group/grp-pg" };
    for (let i = 0; i < 10; i++) {
      ctx.provider.iam.send.mockResolvedValueOnce({ Groups: [group], Marker: "next-page" });
    }

    const result = await iamGroupListHandler({}, ctx);
    expect(ctx.provider.iam.send).toHaveBeenCalledTimes(10);
    expect(result.hints.some(h => h.includes("truncated"))).toBe(true);
  });

  it("HUGR_MAX_PAGES env overrides the default cap", async () => {
    const ctx = { ...makeCtx(), env: { HUGR_MAX_PAGES: "2" } };
    const group = { GroupName: "grp-env", GroupId: "AGPA88", Path: "/", CreateDate: new Date("2024-01-01"), Arn: "arn:aws:iam::123:group/grp-env" };
    for (let i = 0; i < 2; i++) {
      ctx.provider.iam.send.mockResolvedValueOnce({ Groups: [group], Marker: "next-page" });
    }

    await iamGroupListHandler({}, ctx);
    expect(ctx.provider.iam.send).toHaveBeenCalledTimes(2);
  });
});
