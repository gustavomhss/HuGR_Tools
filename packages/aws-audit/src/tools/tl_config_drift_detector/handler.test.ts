import { describe, it, expect, vi, afterEach } from "vitest";
import { configDriftDetectorHandler } from "./handler.js";
vi.mock("@aws-sdk/client-config-service", () => ({ ConfigServiceClient: vi.fn(function () {}), GetDiscoveredResourceCountsCommand: vi.fn(function () {}), DescribeComplianceByResourceCommand: vi.fn(function () {}) }));
function makeCtx() { return { provider: { cloudtrail: { send: vi.fn() }, config: { send: vi.fn() } }, user: { id: "test", tier: "enterprise" } } as any; }
describe("configDriftDetectorHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });
  it("detects drifted resources", async () => {
    const ctx = makeCtx();
    ctx.provider.config.send.mockResolvedValueOnce({ ComplianceByResources: [{ ResourceId: "sg-123", ResourceType: "AWS::EC2::SecurityGroup", Compliance: { ComplianceType: "NON_COMPLIANT" } }] });
    const result = await configDriftDetectorHandler({}, ctx);
    expect(result.content).toContain("sg-123");
  });
  it("reports no drift when compliant", async () => {
    const ctx = makeCtx();
    ctx.provider.config.send.mockResolvedValueOnce({ ComplianceByResources: [] });
    const result = await configDriftDetectorHandler({}, ctx);
    expect(result.content).toContain("No configuration drift");
  });

  it("throws when config API rejects with error", async () => {
    const ctx = makeCtx();
    ctx.provider.config.send.mockRejectedValueOnce(new Error("Config service error"));
    await expect(configDriftDetectorHandler({}, ctx)).rejects.toThrow();
  });
});
