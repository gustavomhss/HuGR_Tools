import { describe, it, expect, vi, afterEach } from "vitest";
import { apiGatewayStageDriftHandler } from "./handler.js";

vi.mock("@aws-sdk/client-api-gateway", () => ({
  APIGatewayClient: vi.fn(function() {}),
  GetRestApisCommand: vi.fn(function() {}),
  GetStagesCommand: vi.fn(function() {}),
}));

function makeCtx() {
  return {
    provider: {
      elb: { send: vi.fn() },
      route53: { send: vi.fn() },
      cloudfront: { send: vi.fn() },
      apigateway: { send: vi.fn() },
    },
    user: { id: "test", tier: "enterprise" },
  } as any;
}

describe("apiGatewayStageDriftHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns stage drift info", async () => {
    const ctx = makeCtx();
    ctx.provider.apigateway.send
      .mockResolvedValueOnce({ items: [{ id: "abc123", name: "my-api" }] })
      .mockResolvedValueOnce({
        item: [
          { stageName: "prod", deploymentId: "dep-1", lastUpdatedDate: new Date("2026-01-01") },
          { stageName: "staging", deploymentId: "dep-2", lastUpdatedDate: new Date("2026-01-02") },
        ],
      });

    const result = await apiGatewayStageDriftHandler({ rest_api_id: "abc123" }, ctx);
    expect(result.content).toContain("prod");
    expect(result.content).toContain("staging");
  });

  it("throws on missing rest_api_id", async () => {
    const ctx = makeCtx();
    await expect(apiGatewayStageDriftHandler({}, ctx)).rejects.toThrow();
  });

  it("throws when apigateway API rejects with error", async () => {
    const ctx = makeCtx();
    ctx.provider.apigateway.send.mockRejectedValueOnce(new Error("Network API error"));
    await expect(apiGatewayStageDriftHandler({ rest_api_id: "abc123" }, ctx)).rejects.toThrow();
  });
});
