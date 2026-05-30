import { describe, it, expect, vi, afterEach } from "vitest";
import { wafRuleEffectivenessHandler } from "./handler.js";
vi.mock("@aws-sdk/client-wafv2", () => ({ WAFV2Client: vi.fn(function () {}), GetWebACLCommand: vi.fn(function () {}) }));
function makeCtx() { return { provider: { guardduty: { send: vi.fn() }, inspector: { send: vi.fn() }, kms: { send: vi.fn() }, secrets: { send: vi.fn() }, securityhub: { send: vi.fn() }, waf: { send: vi.fn() } }, user: { id: "test", tier: "enterprise" } } as any; }
describe("wafRuleEffectivenessHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });
  it("returns rule effectiveness", async () => {
    const ctx = makeCtx();
    ctx.provider.waf.send.mockResolvedValueOnce({ WebACL: { Name: "prod", DefaultAction: { Allow: {} }, Rules: [{ Priority: 1, Name: "rate-limit", Action: { Block: {} } }] } });
    const result = await wafRuleEffectivenessHandler({ acl_name: "prod", acl_id: "abc" }, ctx);
    expect(result.content).toContain("rate-limit");
  });
  it("throws on missing params", async () => { const ctx = makeCtx(); await expect(wafRuleEffectivenessHandler({}, ctx)).rejects.toThrow(); });

  it("throws when waf API rejects with error", async () => {
    const ctx = makeCtx();
    ctx.provider.waf.send.mockRejectedValueOnce(new Error("Security API error"));
    await expect(wafRuleEffectivenessHandler({ acl_name: "prod", acl_id: "abc" }, ctx)).rejects.toThrow();
  });
});
