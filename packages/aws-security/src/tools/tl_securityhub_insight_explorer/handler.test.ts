import { describe, it, expect, vi, afterEach } from "vitest";
import { securityhubInsightExplorerHandler } from "./handler.js";
vi.mock("@aws-sdk/client-securityhub", () => ({ SecurityHubClient: vi.fn(function () {}), GetInsightsCommand: vi.fn(function () {}) }));
function makeCtx() { return { provider: { guardduty: { send: vi.fn() }, inspector: { send: vi.fn() }, kms: { send: vi.fn() }, secrets: { send: vi.fn() }, securityhub: { send: vi.fn() }, waf: { send: vi.fn() } }, user: { id: "test", tier: "enterprise" } } as any; }
describe("securityhubInsightExplorerHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });
  it("returns insights", async () => {
    const ctx = makeCtx();
    ctx.provider.securityhub.send.mockResolvedValueOnce({ Insights: [{ Name: "Top threats", GroupByAttribute: "ResourceType", Filters: { SeverityLabel: {} } }] });
    const result = await securityhubInsightExplorerHandler({}, ctx);
    expect(result.content).toContain("Top threats");
  });
});
