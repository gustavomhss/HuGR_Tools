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
});
