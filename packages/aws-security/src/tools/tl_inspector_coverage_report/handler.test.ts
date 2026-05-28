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
});
