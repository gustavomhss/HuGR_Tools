import { describe, it, expect, vi, afterEach } from "vitest";
import { wafAclInventoryHandler } from "./handler.js";
vi.mock("@aws-sdk/client-wafv2", () => ({ WAFV2Client: vi.fn(function () {}), ListWebACLsCommand: vi.fn(function () {}) }));
function makeCtx() { return { guardduty: { send: vi.fn() }, securityhub: { send: vi.fn() }, waf: { send: vi.fn() }, inspector: { send: vi.fn() }, kms: { send: vi.fn() }, secrets: { send: vi.fn() }, user: { id: "test", tier: "enterprise" } } as any; }
describe("wafAclInventoryHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });
  it("returns WAF ACLs", async () => {
    const ctx = makeCtx();
    ctx.waf.send.mockResolvedValueOnce({ WebACLs: [{ Name: "prod-acl", Id: "abc", Description: "Production" }] });
    const result = await wafAclInventoryHandler({}, ctx);
    expect(result.content).toContain("prod-acl");
  });
});
