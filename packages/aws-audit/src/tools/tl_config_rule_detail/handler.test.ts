import { describe, it, expect, vi, afterEach } from "vitest";
import { configRuleDetailHandler } from "./handler.js";

vi.mock("@aws-sdk/client-config-service", () => ({ ConfigServiceClient: vi.fn(function () {}), DescribeConfigRulesCommand: vi.fn(function () {}) }));

function makeCtx() { return { provider: { cloudtrail: { send: vi.fn() }, config: { send: vi.fn() } }, user: { id: "test", tier: "enterprise" } } as any; }

describe("configRuleDetailHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns rule details", async () => {
    const ctx = makeCtx();
    ctx.provider.config.send.mockResolvedValueOnce({
      ConfigRules: [{ ConfigRuleName: "s3-encryption", ConfigRuleState: "ACTIVE", Source: { Owner: "AWS", SourceIdentifier: "S3_BUCKET_SERVER_SIDE_ENCRYPTION_ENABLED" }, Description: "Checks S3 encryption" }],
    });
    const result = await configRuleDetailHandler({ rule_name: "s3-encryption" }, ctx);
    expect(result.content).toContain("s3-encryption");
    expect(result.content).toContain("ACTIVE");
  });

  it("throws on missing rule_name", async () => {
    const ctx = makeCtx();
    await expect(configRuleDetailHandler({}, ctx)).rejects.toThrow();
  });

  it("throws when config API rejects with error", async () => {
    const ctx = makeCtx();
    ctx.provider.config.send.mockRejectedValueOnce(new Error("Config service error"));
    await expect(configRuleDetailHandler({ rule_name: "s3-encryption" }, ctx)).rejects.toThrow();
  });
});
