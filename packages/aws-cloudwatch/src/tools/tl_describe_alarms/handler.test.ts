import { describe, it, expect, vi, afterEach } from "vitest";
import { describeAlarmsHandler } from "./handler.js";

vi.mock("@aws-sdk/client-cloudwatch", () => ({
  CloudWatchClient: vi.fn(function() {}),
  DescribeAlarmsCommand: vi.fn(function() {}),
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

describe("describeAlarmsHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns alarm list with state distribution", async () => {
    const ctx = makeCtx();
    ctx.provider.metrics.send.mockResolvedValueOnce({
      MetricAlarms: [
        { AlarmName: "high-cpu", StateValue: "ALARM", MetricName: "CPUUtilization", Namespace: "AWS/EC2", Threshold: 90, ComparisonOperator: "GreaterThanThreshold", Period: 300, EvaluationPeriods: 3 },
        { AlarmName: "low-disk", StateValue: "OK", MetricName: "DiskSpaceUtilization", Namespace: "Custom", Threshold: 80, ComparisonOperator: "GreaterThanThreshold", Period: 60, EvaluationPeriods: 1 },
      ],
    });

    const result = await describeAlarmsHandler({}, ctx);
    expect(result.content).toContain("high-cpu");
    expect(result.content).toContain("ALARM: 1");
    expect(result.content).toContain("OK: 1");
    expect(result.hints.length).toBeGreaterThan(0);
  });

  it("throws noDataError when no alarms", async () => {
    const ctx = makeCtx();
    ctx.provider.metrics.send.mockResolvedValueOnce({ MetricAlarms: [] });
    await expect(describeAlarmsHandler({}, ctx)).rejects.toThrow("No data found");
  });

  it("filters by state_value", async () => {
    const ctx = makeCtx();
    ctx.provider.metrics.send.mockResolvedValueOnce({
      MetricAlarms: [
        { AlarmName: "active-alarm", StateValue: "ALARM", MetricName: "Errors", Namespace: "AWS/Lambda" },
      ],
    });

    const result = await describeAlarmsHandler({ state_value: "ALARM" }, ctx);
    expect(result.content).toContain("active-alarm");
  });
});
