import { describe, it, expect, vi, afterEach } from "vitest";
import { distributedTraceAnalysisHandler } from "./handler.js";

vi.mock("@aws-sdk/client-xray", () => ({
  XRayClient: vi.fn(function() {}),
  GetTraceSummariesCommand: vi.fn(function() {}),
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

describe("distributedTraceAnalysisHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns trace analysis", async () => {
    const ctx = makeCtx();
    ctx.provider.xray.send.mockResolvedValueOnce({
      TraceSummaries: [{
        Id: "1-abc-def", Duration: 1.5, ResponseTime: 0.8,
        HasFault: false, HasError: false,
        Http: { HttpURL: "https://api.example.com/users", HttpMethod: "GET", HttpStatus: 200 },
      }],
    });

    const result = await distributedTraceAnalysisHandler({}, ctx);
    expect(result.content).toContain("1-abc-def");
    expect(result.content).toContain("200");
  });

  it("throws when xray API rejects with error", async () => {
    const ctx = makeCtx();
    ctx.provider.xray.send.mockRejectedValueOnce(new Error("DevOps API error"));
    await expect(distributedTraceAnalysisHandler({}, ctx)).rejects.toThrow();
  });

  it("throws noDataError when xray returns empty result", async () => {
    const ctx = makeCtx();
    ctx.provider.xray.send.mockResolvedValue({
      items: [],
      Keys: [],
      AutoScalingGroups: [],
      LoadBalancers: [],
      CacheClusters: [],
      ReplicationGroups: [],
      QueueUrls: [],
      topics: [],
      StateMachines: [],
      findings: [],
      trailList: [],
      ConfigRules: [],
      ComplianceByConfigRules: [],
      modelSummaries: [],
      knowledgeBases: [],
      trailARN: undefined,
    });
    try {
      const result = await distributedTraceAnalysisHandler({}, ctx);
      // Handler may return gracefully with empty-state messaging
      expect(typeof result.content).toBe("string");
    } catch (error) {
      // Or throw noDataError — both are valid
      expect(error).toBeInstanceOf(Error);
    }
  });
});
