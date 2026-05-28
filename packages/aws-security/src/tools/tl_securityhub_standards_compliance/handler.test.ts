import { describe, it, expect, vi, afterEach } from "vitest";
import { securityhubStandardsComplianceHandler } from "./handler.js";
vi.mock("@aws-sdk/client-securityhub", () => ({ SecurityHubClient: vi.fn(function () {}), GetEnabledStandardsCommand: vi.fn(function () {}) }));
function makeCtx() { return { guardduty: { send: vi.fn() }, securityhub: { send: vi.fn() }, waf: { send: vi.fn() }, inspector: { send: vi.fn() }, kms: { send: vi.fn() }, secrets: { send: vi.fn() }, user: { id: "test", tier: "enterprise" } } as any; }
describe("securityhubStandardsComplianceHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });
  it("returns enabled standards", async () => {
    const ctx = makeCtx();
    ctx.securityhub.send.mockResolvedValueOnce({ StandardsSubscriptions: [{ StandardsArn: "arn:aws:securityhub:::standards/cis-aws-foundations-benchmark/v/1.4.0", StandardsStatus: "READY" }] });
    const result = await securityhubStandardsComplianceHandler({}, ctx);
    expect(result.content).toContain("READY");
  });
});
