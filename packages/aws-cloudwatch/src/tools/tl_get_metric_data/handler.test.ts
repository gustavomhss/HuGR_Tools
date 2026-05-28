import { describe, it, expect, vi, afterEach } from "vitest";
import { getMetricDataHandler } from "./handler.js";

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

describe("getMetricDataHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns metric data with summary stats", async () => {
    const ctx = makeCtx();
    const now = new Date();
    ctx.provider.metrics.send.mockResolvedValueOnce({
      MetricDataResults: [{
        Id: "m1",
        Timestamps: [
          new Date(now.getTime() - 600000),
          new Date(now.getTime() - 300000),
          now,
        ],
        Values: [45.0, 60.0, 55.0],
      }],
    });

    const result = await getMetricDataHandler({
      namespace: "AWS/EC2",
      metric_name: "CPUUtilization",
    }, ctx);

    expect(result.content).toContain("AWS/EC2");
    expect(result.content).toContain("CPUUtilization");
    expect(result.content).toContain("Avg:");
    expect(result.content).toContain("3 ");
    expect(result.hints.length).toBeGreaterThan(0);
  });

  it("throws noDataError when no data points", async () => {
    const ctx = makeCtx();
    ctx.provider.metrics.send.mockResolvedValueOnce({
      MetricDataResults: [{ Id: "m1", Timestamps: [], Values: [] }],
    });

    await expect(getMetricDataHandler({
      namespace: "AWS/EC2",
      metric_name: "CPUUtilization",
    }, ctx)).rejects.toThrow("No data found");
  });

  it("validates required namespace", async () => {
    const ctx = makeCtx();
    await expect(getMetricDataHandler({ metric_name: "CPUUtilization" }, ctx))
      .rejects.toThrow("Namespace");
  });
});
