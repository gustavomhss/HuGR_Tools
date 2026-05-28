import { describe, it, expect, vi, afterEach } from "vitest";
import { securityFindingsUnifiedHandler } from "./handler.js";
vi.mock("@aws-sdk/client-securityhub", () => ({ SecurityHubClient: vi.fn(function () {}), GetFindingsCommand: vi.fn(function () {}) }));
function makeCtx() { return { provider: { guardduty: { send: vi.fn() }, inspector: { send: vi.fn() }, kms: { send: vi.fn() }, secrets: { send: vi.fn() }, securityhub: { send: vi.fn() }, waf: { send: vi.fn() } }, user: { id: "test", tier: "enterprise" } } as any; }
describe("securityFindingsUnifiedHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });
  it("returns findings filtered by severity", async () => {
    const ctx = makeCtx();
    ctx.provider.securityhub.send.mockResolvedValueOnce({ Findings: [{ Severity: { Label: "HIGH" }, Title: "Open port", ProductName: "GuardDuty", Resources: [{ Type: "AwsEc2Instance" }], Workflow: { Status: "NEW" } }] });
    const result = await securityFindingsUnifiedHandler({ severity: "HIGH" }, ctx);
    expect(result.content).toContain("Open port");
  });
});
