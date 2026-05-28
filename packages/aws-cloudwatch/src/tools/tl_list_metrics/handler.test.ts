import { describe, it, expect, vi, afterEach } from "vitest";
import { listMetricsHandler } from "./handler.js";

vi.mock("@aws-sdk/client-cloudwatch", () => ({
  CloudWatchClient: vi.fn(function() {}),
  ListMetricsCommand: vi.fn(function() {}),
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

describe("listMetricsHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns metric list with namespace distribution", async () => {
    const ctx = makeCtx();
    ctx.provider.metrics.send.mockResolvedValueOnce({
      Metrics: [
        { Namespace: "AWS/EC2", MetricName: "CPUUtilization", Dimensions: [{ Name: "InstanceId", Value: "i-123" }] },
        { Namespace: "AWS/EC2", MetricName: "NetworkIn", Dimensions: [{ Name: "InstanceId", Value: "i-123" }] },
        { Namespace: "AWS/Lambda", MetricName: "Invocations", Dimensions: [{ Name: "FunctionName", Value: "my-func" }] },
      ],
    });

    const result = await listMetricsHandler({}, ctx);
    expect(result.content).toContain("CPUUtilization");
    expect(result.content).toContain("AWS/EC2: 2");
    expect(result.content).toContain("AWS/Lambda: 1");
    expect(result.hints.length).toBeGreaterThan(0);
  });

  it("throws noDataError when no metrics", async () => {
    const ctx = makeCtx();
    ctx.provider.metrics.send.mockResolvedValueOnce({ Metrics: [] });
    await expect(listMetricsHandler({}, ctx)).rejects.toThrow("No data found");
  });
});
