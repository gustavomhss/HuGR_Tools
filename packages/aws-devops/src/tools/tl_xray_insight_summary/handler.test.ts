import { describe, it, expect, vi, afterEach } from "vitest";
import { xrayInsightSummaryHandler } from "./handler.js";

vi.mock("@aws-sdk/client-xray", () => ({
  XRayClient: vi.fn(function() {}),
  GetInsightSummariesCommand: vi.fn(function() {}),
}));

function makeCtx() {
  return {
    provider: {
      codepipeline: { send: vi.fn() },
      codebuild: { send: vi.fn() },
      ecr: { send: vi.fn() },
      ssm: { send: vi.fn() },
      autoscaling: { send: vi.fn() },
      xray: { send: vi.fn() },
    },
    user: { id: "test", tier: "enterprise" },
  } as any;
}

describe("xrayInsightSummaryHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns insight summaries", async () => {
    const ctx = makeCtx();
    ctx.provider.xray.send.mockResolvedValueOnce({
      InsightSummaries: [{
        InsightId: "insight-abc", GroupName: "Default", State: "ACTIVE",
        Summary: "Increased latency in downstream service",
      }],
    });

    const result = await xrayInsightSummaryHandler({}, ctx);
    expect(result.content).toContain("insight-abc");
    expect(result.content).toContain("ACTIVE");
    expect(result.content).toContain("Increased latency");
  });
});
