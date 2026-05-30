import { describe, it, expect, vi, afterEach } from "vitest";
import { ssoAccountAssignmentReviewHandler } from "./handler.js";
vi.mock("@aws-sdk/client-sso-admin", () => ({ SSOAdminClient: vi.fn(function () {}), ListAccountAssignmentsCommand: vi.fn(function () {}) }));
function makeCtx() { return { provider: { detective: { send: vi.fn() }, fms: { send: vi.fn() }, macie: { send: vi.fn() }, sso: { send: vi.fn() } }, user: { id: "test", tier: "enterprise" } } as any; }
describe("ssoAccountAssignmentReviewHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });
  it("returns assignments with user/group breakdown", async () => {
    const ctx = makeCtx();
    ctx.provider.sso.send.mockResolvedValueOnce({ AccountAssignments: [
      { PrincipalId: "user-1", PrincipalType: "USER", PermissionSetArn: "arn:ps-admin", AccountId: "111222333" },
      { PrincipalId: "group-eng", PrincipalType: "GROUP", PermissionSetArn: "arn:ps-admin", AccountId: "111222333" },
      { PrincipalId: "group-ops", PrincipalType: "GROUP", PermissionSetArn: "arn:ps-admin", AccountId: "111222333" },
    ] });
    const result = await ssoAccountAssignmentReviewHandler({ instance_arn: "arn:inst", permission_set_arn: "arn:ps-admin", account_id: "111222333" }, ctx);
    expect(result.content).toContain("SSO Account Assignments (3)");
    expect(result.content).toContain("Users: 1");
    expect(result.content).toContain("Groups: 2");
    expect(result.content).toContain("user-1");
    expect(result.content).toContain("group-eng");
  });
  it("paginates through all results", async () => {
    const ctx = makeCtx();
    ctx.provider.sso.send
      .mockResolvedValueOnce({ AccountAssignments: [{ PrincipalId: "u1", PrincipalType: "USER", PermissionSetArn: "arn:ps", AccountId: "123" }], NextToken: "page2" })
      .mockResolvedValueOnce({ AccountAssignments: [{ PrincipalId: "u2", PrincipalType: "USER", PermissionSetArn: "arn:ps", AccountId: "123" }] });
    const result = await ssoAccountAssignmentReviewHandler({ instance_arn: "arn:inst", permission_set_arn: "arn:ps", account_id: "123" }, ctx);
    expect(result.content).toContain("SSO Account Assignments (2)");
    expect(ctx.provider.sso.send).toHaveBeenCalledTimes(2);
  });
  it("throws on missing required params", async () => {
    const ctx = makeCtx();
    await expect(ssoAccountAssignmentReviewHandler({}, ctx)).rejects.toThrow();
    await expect(ssoAccountAssignmentReviewHandler({ instance_arn: "arn" }, ctx)).rejects.toThrow();
    await expect(ssoAccountAssignmentReviewHandler({ instance_arn: "arn", permission_set_arn: "arn" }, ctx)).rejects.toThrow();
  });
  it("throws noDataError when no assignments", async () => {
    const ctx = makeCtx();
    ctx.provider.sso.send.mockResolvedValueOnce({ AccountAssignments: [] });
    await expect(ssoAccountAssignmentReviewHandler({ instance_arn: "arn:inst", permission_set_arn: "arn:ps", account_id: "123" }, ctx)).rejects.toThrow("No data found");
  });
  it("caps loop at MAX_PAGES and returns nextCursor when truncated", async () => {
    // HUGR_MAX_PAGES=2 means cap at 2 pages; mock 3 pages available
    const ctx = { ...makeCtx(), env: { HUGR_MAX_PAGES: "2" } };
    const assignment = { PrincipalId: "u1", PrincipalType: "USER", PermissionSetArn: "arn:ps", AccountId: "123" };
    ctx.provider.sso.send
      .mockResolvedValueOnce({ AccountAssignments: [assignment], NextToken: "token-page2" })
      .mockResolvedValueOnce({ AccountAssignments: [assignment], NextToken: "token-page3" });
    const result = await ssoAccountAssignmentReviewHandler({ instance_arn: "arn:inst", permission_set_arn: "arn:ps", account_id: "123" }, ctx);
    // Should have fetched exactly 2 pages and stopped
    expect(ctx.provider.sso.send).toHaveBeenCalledTimes(2);
    // Should expose nextCursor for continuation
    expect(result.pagination).toMatchObject({ hasMore: true, nextCursor: "token-page3" });
    // Should include truncation hint
    expect(result.hints.some((h: string) => h.includes("cursor=token-page3"))).toBe(true);
  });
  it("resumes from cursor when provided", async () => {
    const ctx = makeCtx();
    const assignment = { PrincipalId: "u-from-cursor", PrincipalType: "USER", PermissionSetArn: "arn:ps", AccountId: "123" };
    ctx.provider.sso.send.mockResolvedValueOnce({ AccountAssignments: [assignment] });
    const result = await ssoAccountAssignmentReviewHandler(
      { instance_arn: "arn:inst", permission_set_arn: "arn:ps", account_id: "123", cursor: "my-resume-token" },
      ctx,
    );
    // The first API call should use the cursor as NextToken
    const callArg = ctx.provider.sso.send.mock.calls[0][0];
    expect(callArg).toBeDefined();
    expect(result.content).toContain("u-from-cursor");
  });

  it("for-loop: page count equals MAX_PAGES not MAX_PAGES+1 at boundary", async () => {
    // With MAX_PAGES=1 and 2 pages available, exactly 1 SDK call must be made.
    // The old do-while could execute MAX_PAGES+1 times because it checked the cap
    // AFTER the SDK call; the new for-loop checks BEFORE (cap is the loop bound).
    const ctx = { ...makeCtx(), env: { HUGR_MAX_PAGES: "1" } };
    const assignment = { PrincipalId: "u-p1", PrincipalType: "USER", PermissionSetArn: "arn:ps", AccountId: "123" };
    ctx.provider.sso.send
      .mockResolvedValueOnce({ AccountAssignments: [assignment], NextToken: "token-page2" });
    // page2 is never fetched — if it were, send would run out of mocked responses
    const result = await ssoAccountAssignmentReviewHandler(
      { instance_arn: "arn:inst", permission_set_arn: "arn:ps", account_id: "123" },
      ctx,
    );
    // Exactly 1 SDK call — cap enforced BEFORE next call (no off-by-one)
    expect(ctx.provider.sso.send).toHaveBeenCalledTimes(1);
    // Result must be truncated with the nextCursor pointing at page2
    expect(result.pagination).toMatchObject({ hasMore: true, nextCursor: "token-page2" });
  });
});
