import { describe, it, expect, vi, afterEach } from "vitest";
import { resourceComplianceLookupHandler } from "./handler.js";
vi.mock("@aws-sdk/client-config-service", () => ({ ConfigServiceClient: vi.fn(function () {}), GetComplianceDetailsByResourceCommand: vi.fn(function () {}) }));
function makeCtx() { return { provider: { cloudtrail: { send: vi.fn() }, config: { send: vi.fn() } }, user: { id: "test", tier: "enterprise" } } as any; }
describe("resourceComplianceLookupHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });
  it("returns compliance for a resource", async () => {
    const ctx = makeCtx();
    ctx.provider.config.send.mockResolvedValueOnce({ EvaluationResults: [{ EvaluationResultIdentifier: { EvaluationResultQualifier: { ConfigRuleName: "s3-enc" } }, ComplianceType: "COMPLIANT" }] });
    const result = await resourceComplianceLookupHandler({ resource_id: "my-bucket", resource_type: "AWS::S3::Bucket" }, ctx);
    expect(result.content).toContain("s3-enc");
    expect(result.content).toContain("COMPLIANT");
  });
  it("throws on missing params", async () => { const ctx = makeCtx(); await expect(resourceComplianceLookupHandler({}, ctx)).rejects.toThrow(); });

  it("throws when config API rejects with error", async () => {
    const ctx = makeCtx();
    ctx.provider.config.send.mockRejectedValueOnce(new Error("Config service error"));
    await expect(resourceComplianceLookupHandler({ resource_id: "my-bucket", resource_type: "AWS::S3::Bucket" }, ctx)).rejects.toThrow();
  });
});
