import { describe, it, expect, vi, afterEach } from "vitest";
import { apiGatewayInventoryHandler } from "./handler.js";
vi.mock("@aws-sdk/client-api-gateway", () => ({
  APIGatewayClient: vi.fn(function() {}),
  GetRestApisCommand: vi.fn(function() {}),
}));
function makeCtx() {
  return { provider: { elb: { send: vi.fn() }, route53: { send: vi.fn() }, cloudfront: { send: vi.fn() }, apigateway: { send: vi.fn() } }, user: { id: "test", tier: "enterprise" } } as any;
}
describe("apiGatewayInventoryHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });
  it("returns API inventory", async () => {
    const ctx = makeCtx();
    ctx.provider.apigateway.send.mockResolvedValueOnce({
      items: [{ id: "abc123", name: "my-api", endpointConfiguration: { types: ["REGIONAL"] } }],
    });
    const result = await apiGatewayInventoryHandler({}, ctx);
    expect(result.content).toContain("my-api");
    expect(result.content).toContain("REGIONAL");
  });
  it("throws noDataError when empty", async () => {
    const ctx = makeCtx();
    ctx.provider.apigateway.send.mockResolvedValueOnce({ items: [] });
    await expect(apiGatewayInventoryHandler({}, ctx)).rejects.toThrow("No data found");
  });

  it("throws when apigateway API rejects with error", async () => {
    const ctx = makeCtx();
    ctx.provider.apigateway.send.mockRejectedValueOnce(new Error("Network API error"));
    await expect(apiGatewayInventoryHandler({}, ctx)).rejects.toThrow();
  });
});
