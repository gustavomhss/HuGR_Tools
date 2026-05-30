import { describe, it, expect, vi, afterEach } from "vitest";
import { provisionedThroughputStatusHandler } from "./handler.js";

vi.mock("@aws-sdk/client-bedrock", () => ({
  BedrockClient: vi.fn(function() {}),
  ListProvisionedModelThroughputsCommand: vi.fn(function() {}),
}));

function makeCtx() {
  return { provider: { bedrock: { send: vi.fn() }, bedrockAgent: { send: vi.fn() } }, user: { id: "test", plan: "enterprise" } } as any;
}

describe("provisionedThroughputStatusHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns provisioned throughputs", async () => {
    const ctx = makeCtx();
    ctx.provider.bedrock.send.mockResolvedValueOnce({
      provisionedModelSummaries: [
        { provisionedModelName: "my-pt", modelArn: "arn:aws:bedrock:us-east-1::foundation-model/anthropic.claude-v2", desiredModelUnits: 1, status: "InService", commitmentDuration: "OneMonth", creationTime: new Date("2026-01-01") },
      ],
    });
    const result = await provisionedThroughputStatusHandler({}, ctx);
    expect(result.content).toContain("Provisioned Throughput");
    expect(result.content).toContain("my-pt");
    expect(result.content).toContain("InService");
  });

  it("throws noDataError when empty", async () => {
    const ctx = makeCtx();
    ctx.provider.bedrock.send.mockResolvedValueOnce({ provisionedModelSummaries: [] });
    await expect(provisionedThroughputStatusHandler({}, ctx)).rejects.toThrow("No data found");
  });

  it("throws when bedrock API rejects with error", async () => {
    const ctx = makeCtx();
    ctx.provider.bedrock.send.mockRejectedValueOnce(new Error("Bedrock API error"));
    await expect(provisionedThroughputStatusHandler({}, ctx)).rejects.toThrow();
  });
});
