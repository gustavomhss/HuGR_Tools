import { describe, it, expect, vi, afterEach } from "vitest";
import { detectiveGraphInvestigationHandler } from "./handler.js";
vi.mock("@aws-sdk/client-detective", () => ({ DetectiveClient: vi.fn(function () {}), ListGraphsCommand: vi.fn(function () {}), ListMembersCommand: vi.fn(function () {}) }));
function makeCtx() { return { provider: { detective: { send: vi.fn() }, fms: { send: vi.fn() }, macie: { send: vi.fn() }, sso: { send: vi.fn() } }, user: { id: "test", tier: "enterprise" } } as any; }
describe("detectiveGraphInvestigationHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });
  it("lists graphs and members for a single graph", async () => {
    const ctx = makeCtx();
    ctx.provider.detective.send
      .mockResolvedValueOnce({ GraphList: [{ Arn: "arn:aws:detective:us-east-1:123:graph/abc", CreatedTime: new Date("2026-01-01") }] })
      .mockResolvedValueOnce({ MemberDetails: [{ AccountId: "111222333", EmailAddress: "admin@corp.com", Status: "ENABLED", InvitedTime: new Date("2026-01-02") }] });
    const result = await detectiveGraphInvestigationHandler({}, ctx);
    expect(result.content).toContain("Detective Behavior Graphs");
    expect(result.content).toContain("arn:aws:detective");
    expect(result.content).toContain("111222333");
    expect(result.content).toContain("ENABLED");
  });
  it("lists only graphs when multiple exist and no ARN specified", async () => {
    const ctx = makeCtx();
    ctx.provider.detective.send.mockResolvedValueOnce({ GraphList: [
      { Arn: "arn:aws:detective:us-east-1:123:graph/abc", CreatedTime: new Date("2026-01-01") },
      { Arn: "arn:aws:detective:us-east-1:123:graph/def", CreatedTime: new Date("2026-02-01") },
    ] });
    const result = await detectiveGraphInvestigationHandler({}, ctx);
    expect(result.content).toContain("2");
    expect(ctx.provider.detective.send).toHaveBeenCalledTimes(1);
  });
  it("throws noDataError when no graphs", async () => {
    const ctx = makeCtx();
    ctx.provider.detective.send.mockResolvedValueOnce({ GraphList: [] });
    await expect(detectiveGraphInvestigationHandler({}, ctx)).rejects.toThrow("No data found");
  });
});
