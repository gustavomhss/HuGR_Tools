import { describe, it, expect, vi, afterEach } from "vitest";
import { kmsKeyPolicyAnalyzerHandler } from "./handler.js";
vi.mock("@aws-sdk/client-kms", () => ({ KMSClient: vi.fn(function () {}), GetKeyPolicyCommand: vi.fn(function () {}), DescribeKeyCommand: vi.fn(function () {}) }));
function makeCtx() { return { provider: { guardduty: { send: vi.fn() }, inspector: { send: vi.fn() }, kms: { send: vi.fn() }, secrets: { send: vi.fn() }, securityhub: { send: vi.fn() }, waf: { send: vi.fn() } }, user: { id: "test", tier: "enterprise" } } as any; }
describe("kmsKeyPolicyAnalyzerHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });
  it("analyzes key policy", async () => {
    const ctx = makeCtx();
    ctx.provider.kms.send.mockResolvedValueOnce({ KeyMetadata: { KeyId: "key-1", KeyState: "Enabled", KeyManager: "CUSTOMER" } })
      .mockResolvedValueOnce({ Policy: JSON.stringify({ Statement: [{ Sid: "root", Effect: "Allow", Principal: { AWS: "arn:aws:iam::123:root" } }] }) });
    const result = await kmsKeyPolicyAnalyzerHandler({ key_id: "key-1" }, ctx);
    expect(result.content).toContain("root");
    expect(result.content).toContain("Allow");
  });
  it("throws on missing key_id", async () => { const ctx = makeCtx(); await expect(kmsKeyPolicyAnalyzerHandler({}, ctx)).rejects.toThrow(); });

  it("throws when kms API rejects with error", async () => {
    const ctx = makeCtx();
    ctx.provider.kms.send.mockRejectedValueOnce(new Error("Security API error"));
    await expect(kmsKeyPolicyAnalyzerHandler({ key_id: "key-1" }, ctx)).rejects.toThrow();
  });
});
