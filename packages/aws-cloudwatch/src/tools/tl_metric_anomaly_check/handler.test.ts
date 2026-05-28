import { describe, it, expect, vi, afterEach } from "vitest";
import { metricAnomalyCheckHandler } from "./handler.js";

vi.mock("@aws-sdk/client-cloudwatch", () => ({
  CloudWatchClient: vi.fn(function() {}),
  GetMetricDataCommand: vi.fn(function() {}),
}));

function makeCtx() {
  return {
    provider: {
      metrics: { send: vi.fn() },
      logs: { send: vi.fn() },
    },
    user: { id: "test", tier: "enterprise" },
  } as any;
}

describe("metricAnomalyCheckHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("detects anomaly when recent deviates from baseline", async () => {
    const ctx = makeCtx();
    ctx.provider.metrics.send
      // Baseline: avg ~50, stddev ~5
      .mockResolvedValueOnce({
        MetricDataResults: [{
          Id: "baseline",
          Values: [48, 52, 50, 49, 51, 50, 47, 53, 50, 50],
          Timestamps: Array(10).fill(null).map(() => new Date()),
        }],
      })
      // Recent: avg ~90 (way above baseline)
      .mockResolvedValueOnce({
        MetricDataResults: [{
          Id: "recent",
          Values: [88, 92, 90, 89, 91],
          Timestamps: Array(5).fill(null).map(() => new Date()),
        }],
      });

    const result = await metricAnomalyCheckHandler({
      namespace: "AWS/EC2",
      metric_name: "CPUUtilization",
    }, ctx);

    expect(result.content).toContain("ANOMALY DETECTED");
    expect(result.content).toContain("above");
    expect(result.hints.some(h => h.includes("ANOMALY"))).toBe(true);
  });

  it("reports normal when within threshold", async () => {
    const ctx = makeCtx();
    ctx.provider.metrics.send
      .mockResolvedValueOnce({
        MetricDataResults: [{
          Id: "baseline",
          Values: [50, 50, 50, 50, 50],
          Timestamps: Array(5).fill(null).map(() => new Date()),
        }],
      })
      .mockResolvedValueOnce({
        MetricDataResults: [{
          Id: "recent",
          Values: [51, 49, 50],
          Timestamps: Array(3).fill(null).map(() => new Date()),
        }],
      });

    const result = await metricAnomalyCheckHandler({
      namespace: "AWS/EC2",
      metric_name: "CPUUtilization",
    }, ctx);

    expect(result.content).toContain("NORMAL");
  });

  it("validates required params", async () => {
    const ctx = makeCtx();
    await expect(metricAnomalyCheckHandler({ metric_name: "CPU" }, ctx)).rejects.toThrow("Namespace");
  });
});
