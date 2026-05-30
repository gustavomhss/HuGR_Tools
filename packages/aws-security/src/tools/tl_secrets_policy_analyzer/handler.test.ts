import { describe, it, expect, vi, afterEach } from "vitest";
import { secretsPolicyAnalyzerHandler } from "./handler.js";
vi.mock("@aws-sdk/client-secrets-manager", () => ({ SecretsManagerClient: vi.fn(function () {}), GetResourcePolicyCommand: vi.fn(function () {}), DescribeSecretCommand: vi.fn(function () {}) }));
function makeCtx() { return { provider: { guardduty: { send: vi.fn() }, inspector: { send: vi.fn() }, kms: { send: vi.fn() }, secrets: { send: vi.fn() }, securityhub: { send: vi.fn() }, waf: { send: vi.fn() } }, user: { id: "test", tier: "enterprise" } } as any; }
describe("secretsPolicyAnalyzerHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });
  it("analyzes secret policy", async () => {
    const ctx = makeCtx();
    ctx.provider.secrets.send.mockResolvedValueOnce({ Name: "db-pass", RotationEnabled: true })
      .mockResolvedValueOnce({ ResourcePolicy: JSON.stringify({ Statement: [{ Sid: "AllowLambda", Effect: "Allow", Principal: { AWS: "arn:aws:iam::123:role/lambda" } }] }) });
    const result = await secretsPolicyAnalyzerHandler({ secret_id: "db-pass" }, ctx);
    expect(result.content).toContain("AllowLambda");
  });
  it("throws on missing secret_id", async () => { const ctx = makeCtx(); await expect(secretsPolicyAnalyzerHandler({}, ctx)).rejects.toThrow(); });

  it("throws when secrets API rejects with error", async () => {
    const ctx = makeCtx();
    ctx.provider.secrets.send.mockRejectedValueOnce(new Error("Security API error"));
    await expect(secretsPolicyAnalyzerHandler({ secret_id: "db-pass" }, ctx)).rejects.toThrow();
  });
});
