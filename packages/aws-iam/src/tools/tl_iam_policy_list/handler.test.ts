import { describe, it, expect, vi, afterEach } from "vitest";
import { iamPolicyListHandler } from "./handler.js";

vi.mock("@aws-sdk/client-iam", () => ({
  IAMClient: vi.fn(function() {}),
  ListPoliciesCommand: vi.fn(function() {}),
}));

function makeCtx() {
  return { provider: { iam: { send: vi.fn() } }, user: { id: "test", tier: "enterprise" } } as any;
}

describe("iamPolicyListHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns policy list with attachment stats", async () => {
    const ctx = makeCtx();
    ctx.provider.iam.send.mockResolvedValueOnce({
      Policies: [
        { PolicyName: "AdminAccess", Arn: "arn:aws:iam::123:policy/AdminAccess", AttachmentCount: 3, DefaultVersionId: "v2", CreateDate: new Date("2024-01-01") },
        { PolicyName: "ReadOnly", Arn: "arn:aws:iam::123:policy/ReadOnly", AttachmentCount: 0, DefaultVersionId: "v1", CreateDate: new Date("2024-06-01") },
      ],
    });

    const result = await iamPolicyListHandler({}, ctx);
    expect(result.content).toContain("AdminAccess");
    expect(result.content).toContain("ReadOnly");
    expect(result.content).toContain("Attached: 1");
    expect(result.hints.length).toBeGreaterThan(0);
  });

  it("throws noDataError when no policies", async () => {
    const ctx = makeCtx();
    ctx.provider.iam.send.mockResolvedValueOnce({ Policies: [] });

    await expect(iamPolicyListHandler({}, ctx)).rejects.toThrow("No data found");
  });

  it("paginates via Marker and emits truncation hint when cap hit", async () => {
    const ctx = makeCtx();
    const policy = { PolicyName: "pol-pg", Arn: "arn:aws:iam::123:policy/pol-pg", AttachmentCount: 0, DefaultVersionId: "v1", CreateDate: new Date("2024-01-01") };
    for (let i = 0; i < 10; i++) {
      ctx.provider.iam.send.mockResolvedValueOnce({ Policies: [policy], Marker: "next-page" });
    }

    const result = await iamPolicyListHandler({}, ctx);
    expect(ctx.provider.iam.send).toHaveBeenCalledTimes(10);
    expect(result.hints.some(h => h.includes("truncated"))).toBe(true);
  });

  it("HUGR_MAX_PAGES env overrides the default cap", async () => {
    const ctx = { ...makeCtx(), env: { HUGR_MAX_PAGES: "2" } };
    const policy = { PolicyName: "pol-env", Arn: "arn:aws:iam::123:policy/pol-env", AttachmentCount: 0, DefaultVersionId: "v1", CreateDate: new Date("2024-01-01") };
    for (let i = 0; i < 2; i++) {
      ctx.provider.iam.send.mockResolvedValueOnce({ Policies: [policy], Marker: "next-page" });
    }

    await iamPolicyListHandler({}, ctx);
    expect(ctx.provider.iam.send).toHaveBeenCalledTimes(2);
  });
});
