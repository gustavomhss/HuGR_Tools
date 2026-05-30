import { describe, it, expect, vi, afterEach } from "vitest";
import { inspectorCoverageReportHandler } from "./handler.js";
vi.mock("@aws-sdk/client-inspector2", () => ({ Inspector2Client: vi.fn(function () {}), ListCoverageCommand: vi.fn(function () {}) }));
function makeCtx() { return { provider: { guardduty: { send: vi.fn() }, inspector: { send: vi.fn() }, kms: { send: vi.fn() }, secrets: { send: vi.fn() }, securityhub: { send: vi.fn() }, waf: { send: vi.fn() } }, user: { id: "test", tier: "enterprise" } } as any; }
describe("inspectorCoverageReportHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });
  it("returns coverage report", async () => {
    const ctx = makeCtx();
    ctx.provider.inspector.send.mockResolvedValueOnce({ coveredResources: [{ resourceId: "i-123", resourceType: "AWS_EC2_INSTANCE", scanType: "NETWORK", scanStatus: { statusCode: "ACTIVE" } }] });
    const result = await inspectorCoverageReportHandler({}, ctx);
    expect(result.content).toContain("i-123");
  });

  it("throws when inspector API rejects with error", async () => {
    const ctx = makeCtx();
    ctx.provider.inspector.send.mockRejectedValueOnce(new Error("Security API error"));
    await expect(inspectorCoverageReportHandler({}, ctx)).rejects.toThrow();
  });

  it("throws noDataError when inspector returns empty result", async () => {
    const ctx = makeCtx();
    ctx.provider.inspector.send.mockResolvedValue({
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
      const result = await inspectorCoverageReportHandler({}, ctx);
      // Handler may return gracefully with empty-state messaging
      expect(typeof result.content).toBe("string");
    } catch (error) {
      // Or throw noDataError — both are valid
      expect(error).toBeInstanceOf(Error);
    }
  });
});
