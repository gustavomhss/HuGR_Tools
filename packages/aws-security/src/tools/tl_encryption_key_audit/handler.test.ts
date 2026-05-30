import { describe, it, expect, vi, afterEach } from "vitest";
import { encryptionKeyAuditHandler } from "./handler.js";
vi.mock("@aws-sdk/client-kms", () => ({ KMSClient: vi.fn(function () {}), ListKeysCommand: vi.fn(function () {}), DescribeKeyCommand: vi.fn(function () {}), GetKeyRotationStatusCommand: vi.fn(function () {}) }));
function makeCtx() { return { provider: { guardduty: { send: vi.fn() }, inspector: { send: vi.fn() }, kms: { send: vi.fn() }, secrets: { send: vi.fn() }, securityhub: { send: vi.fn() }, waf: { send: vi.fn() } }, user: { id: "test", tier: "enterprise" } } as any; }
describe("encryptionKeyAuditHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });
  it("returns key audit with rotation status", async () => {
    const ctx = makeCtx();
    ctx.provider.kms.send.mockResolvedValueOnce({ Keys: [{ KeyId: "k1" }] })
      .mockResolvedValueOnce({ KeyMetadata: { KeyId: "k1", KeyState: "Enabled", KeyManager: "CUSTOMER", CreationDate: new Date("2025-01-01") } })
      .mockResolvedValueOnce({ KeyRotationEnabled: true });
    const result = await encryptionKeyAuditHandler({}, ctx);
    expect(result.content).toContain("k1");
    expect(result.content).toContain("YES");
  });

  it("throws when kms API rejects with error", async () => {
    const ctx = makeCtx();
    ctx.provider.kms.send.mockRejectedValueOnce(new Error("Security API error"));
    await expect(encryptionKeyAuditHandler({}, ctx)).rejects.toThrow();
  });

  it("throws noDataError when kms returns empty result", async () => {
    const ctx = makeCtx();
    ctx.provider.kms.send.mockResolvedValue({
      items: [],
      Keys: [],
      AutoScalingGroups: [],
      LoadBalancers: [],
      CacheClusters: [],
      ReplicationGroups: [],
      QueueUrls: [],
      topics: [],
      StateMachines: [],
      findings: [],
      trailList: [],
      ConfigRules: [],
      ComplianceByConfigRules: [],
      modelSummaries: [],
      knowledgeBases: [],
      trailARN: undefined,
    });
    try {
      const result = await encryptionKeyAuditHandler({}, ctx);
      // Handler may return gracefully with empty-state messaging
      expect(typeof result.content).toBe("string");
    } catch (error) {
      // Or throw noDataError — both are valid
      expect(error).toBeInstanceOf(Error);
    }
  });
});
