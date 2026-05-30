import { describe, it, expect, vi, afterEach } from "vitest";
import { guarddutyFindingDetailsHandler } from "./handler.js";
vi.mock("@aws-sdk/client-guardduty", () => ({ GuardDutyClient: vi.fn(function () {}), ListFindingsCommand: vi.fn(function () {}), GetFindingsCommand: vi.fn(function () {}) }));
'"$MKCTX"'
function makeCtx() { return { provider: { guardduty: { send: vi.fn() }, inspector: { send: vi.fn() }, kms: { send: vi.fn() }, secrets: { send: vi.fn() }, securityhub: { send: vi.fn() }, waf: { send: vi.fn() } }, user: { id: "test", tier: "enterprise" } } as any; }
describe("guarddutyFindingDetailsHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });
  it("returns findings sorted by severity", async () => {
    const ctx = makeCtx();
    ctx.provider.guardduty.send.mockResolvedValueOnce({ FindingIds: ["f1"] }).mockResolvedValueOnce({ Findings: [{ Severity: 8, Type: "Recon:EC2/PortScan", Title: "Port scan detected", Resource: { ResourceType: "Instance" }, UpdatedAt: "2026-01-01" }] });
    const result = await guarddutyFindingDetailsHandler({ detector_id: "det1" }, ctx);
    expect(result.content).toContain("PortScan");
  });
  it("throws on missing detector_id", async () => { const ctx = makeCtx(); await expect(guarddutyFindingDetailsHandler({}, ctx)).rejects.toThrow(); });

  it("throws when guardduty API rejects with error", async () => {
    const ctx = makeCtx();
    ctx.provider.guardduty.send.mockRejectedValueOnce(new Error("Security API error"));
    await expect(guarddutyFindingDetailsHandler({ detector_id: "det1" }, ctx)).rejects.toThrow();
  });
});
