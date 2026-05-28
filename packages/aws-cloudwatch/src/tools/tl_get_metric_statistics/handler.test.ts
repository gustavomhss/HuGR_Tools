import { describe, it, expect, vi, afterEach } from "vitest";
import { getMetricStatisticsHandler } from "./handler.js";

vi.mock("@aws-sdk/client-cloudwatch", () => ({
  CloudWatchClient: vi.fn(function() {}),
  GetMetricStatisticsCommand: vi.fn(function() {}),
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

describe("getMetricStatisticsHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns statistics with summary", async () => {
    const ctx = makeCtx();
    const now = new Date();
    ctx.provider.metrics.send.mockResolvedValueOnce({
      Datapoints: [
        { Timestamp: new Date(now.getTime() - 600000), Average: 30.5, Minimum: 20.0, Maximum: 50.0 },
        { Timestamp: new Date(now.getTime() - 300000), Average: 45.2, Minimum: 35.0, Maximum: 60.0 },
        { Timestamp: now, Average: 38.1, Minimum: 25.0, Maximum: 55.0 },
      ],
    });

    const result = await getMetricStatisticsHandler({
      namespace: "AWS/EC2",
      metric_name: "CPUUtilization",
    }, ctx);

    expect(result.content).toContain("AWS/EC2");
    expect(result.content).toContain("CPUUtilization");
    expect(result.content).toContain("Overall");
    expect(result.hints.length).toBeGreaterThan(0);
  });

  it("validates required params", async () => {
    const ctx = makeCtx();
    await expect(getMetricStatisticsHandler({ metric_name: "CPU" }, ctx)).rejects.toThrow("Namespace");
    await expect(getMetricStatisticsHandler({ namespace: "AWS/EC2" }, ctx)).rejects.toThrow("Metric name");
  });

  it("throws noDataError on empty datapoints", async () => {
    const ctx = makeCtx();
    ctx.provider.metrics.send.mockResolvedValueOnce({ Datapoints: [] });
    await expect(getMetricStatisticsHandler({
      namespace: "AWS/EC2",
      metric_name: "CPUUtilization",
    }, ctx)).rejects.toThrow("No data found");
  });
});
