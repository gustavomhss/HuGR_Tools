import { describe, it, expect, vi, afterEach } from "vitest";
import { apiGatewayUsageAnalysisHandler } from "./handler.js";
vi.mock("@aws-sdk/client-api-gateway", () => ({
  APIGatewayClient: vi.fn(function() {}),
  GetRestApisCommand: vi.fn(function() {}),
  GetUsagePlansCommand: vi.fn(function() {}),
}));
function makeCtx() {
  return { provider: { elb: { send: vi.fn() }, route53: { send: vi.fn() }, cloudfront: { send: vi.fn() }, apigateway: { send: vi.fn() } }, user: { id: "test", tier: "enterprise" } } as any;
}
describe("apiGatewayUsageAnalysisHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });
  it("returns usage analysis", async () => {
    const ctx = makeCtx();
    ctx.provider.apigateway.send
      .mockResolvedValueOnce({ items: [{ id: "abc", name: "my-api" }] })
      .mockResolvedValueOnce({
        items: [{ id: "p1", name: "basic-plan", throttle: { rateLimit: 100, burstLimit: 200 }, quota: { limit: 10000, period: "MONTH" } }],
      });
    const result = await apiGatewayUsageAnalysisHandler({}, ctx);
    expect(result.content).toContain("basic-plan");
    expect(result.content).toContain("100");
  });
});
