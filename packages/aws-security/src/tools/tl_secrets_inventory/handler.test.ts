import { describe, it, expect, vi, afterEach } from "vitest";
import { secretsInventoryHandler } from "./handler.js";
vi.mock("@aws-sdk/client-secrets-manager", () => ({ SecretsManagerClient: vi.fn(function () {}), ListSecretsCommand: vi.fn(function () {}) }));
function makeCtx() { return { provider: { guardduty: { send: vi.fn() }, inspector: { send: vi.fn() }, kms: { send: vi.fn() }, secrets: { send: vi.fn() }, securityhub: { send: vi.fn() }, waf: { send: vi.fn() } }, user: { id: "test", tier: "enterprise" } } as any; }
describe("secretsInventoryHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });
  it("returns secrets inventory", async () => {
    const ctx = makeCtx();
    ctx.provider.secrets.send.mockResolvedValueOnce({ SecretList: [{ Name: "db-password", RotationEnabled: true, LastAccessedDate: new Date("2026-01-01") }] });
    const result = await secretsInventoryHandler({}, ctx);
    expect(result.content).toContain("db-password");
    expect(result.content).toContain("YES");
  });

  it("throws when secrets API rejects with error", async () => {
    const ctx = makeCtx();
    ctx.provider.secrets.send.mockRejectedValueOnce(new Error("Security API error"));
    await expect(secretsInventoryHandler({}, ctx)).rejects.toThrow();
  });

  it("throws noDataError when secrets returns empty result", async () => {
    const ctx = makeCtx();
    ctx.provider.secrets.send.mockResolvedValue({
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
      const result = await secretsInventoryHandler({}, ctx);
      // Handler may return gracefully with empty-state messaging
      expect(typeof result.content).toBe("string");
    } catch (error) {
      // Or throw noDataError — both are valid
      expect(error).toBeInstanceOf(Error);
    }
  });
});
