import { describe, it, expect, vi, afterEach } from "vitest";
import { inspectorFindingDetailsHandler } from "./handler.js";
vi.mock("@aws-sdk/client-inspector2", () => ({ Inspector2Client: vi.fn(function () {}), ListFindingsCommand: vi.fn(function () {}) }));
function makeCtx() { return { provider: { guardduty: { send: vi.fn() }, inspector: { send: vi.fn() }, kms: { send: vi.fn() }, secrets: { send: vi.fn() }, securityhub: { send: vi.fn() }, waf: { send: vi.fn() } }, user: { id: "test", tier: "enterprise" } } as any; }
describe("inspectorFindingDetailsHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });
  it("returns findings by severity", async () => {
    const ctx = makeCtx();
    ctx.provider.inspector.send.mockResolvedValueOnce({ findings: [{ severity: "HIGH", title: "CVE-2024-1234", type: "PACKAGE_VULNERABILITY", resources: [{ type: "AWS_ECR_CONTAINER_IMAGE" }], status: "ACTIVE" }] });
    const result = await inspectorFindingDetailsHandler({ severity: "HIGH" }, ctx);
    expect(result.content).toContain("CVE-2024-1234");
  });
});
