import { describe, it, expect, vi, afterEach } from "vitest";
import { configRuleRemediationHandler } from "./handler.js";
vi.mock("@aws-sdk/client-config-service", () => ({ ConfigServiceClient: vi.fn(function () {}), DescribeRemediationConfigurationsCommand: vi.fn(function () {}) }));
function makeCtx() { return { provider: { cloudtrail: { send: vi.fn() }, config: { send: vi.fn() } }, user: { id: "test", tier: "enterprise" } } as any; }
describe("configRuleRemediationHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });
  it("returns remediation config", async () => {
    const ctx = makeCtx();
    ctx.provider.config.send.mockResolvedValueOnce({ RemediationConfigurations: [{ TargetId: "AWS-EnableS3Encryption", TargetType: "SSM_DOCUMENT", Automatic: true }] });
    const result = await configRuleRemediationHandler({ rule_name: "s3-enc" }, ctx);
    expect(result.content).toContain("AWS-EnableS3Encryption");
    expect(result.content).toContain("YES");
  });
  it("throws on missing rule_name", async () => { const ctx = makeCtx(); await expect(configRuleRemediationHandler({} as any, ctx)).rejects.toThrow(); });
});
