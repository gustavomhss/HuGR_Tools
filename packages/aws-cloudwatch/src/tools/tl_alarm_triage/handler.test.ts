import { describe, it, expect, vi, afterEach } from "vitest";
import { alarmTriageHandler } from "./handler.js";

vi.mock("@aws-sdk/client-cloudwatch", () => ({
  CloudWatchClient: vi.fn(function() {}),
  DescribeAlarmsCommand: vi.fn(function() {}),
  DescribeAlarmHistoryCommand: vi.fn(function() {}),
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

describe("alarmTriageHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns enriched triage for alarming alarms", async () => {
    const ctx = makeCtx();
    ctx.provider.metrics.send
      // DescribeAlarms (ALARM)
      .mockResolvedValueOnce({
        MetricAlarms: [{
          AlarmName: "high-cpu",
          StateValue: "ALARM",
          MetricName: "CPUUtilization",
          Namespace: "AWS/EC2",
          Threshold: 80,
          Period: 300,
          Statistic: "Average",
          Dimensions: [],
          StateUpdatedTimestamp: new Date(),
        }],
      })
      // DescribeAlarms (all)
      .mockResolvedValueOnce({
        MetricAlarms: [
          { AlarmName: "high-cpu", StateValue: "ALARM" },
          { AlarmName: "low-disk", StateValue: "OK" },
        ],
      })
      // GetMetricData for high-cpu
      .mockResolvedValueOnce({
        MetricDataResults: [{ Id: "m1", Values: [95.5], Timestamps: [new Date()] }],
      })
      // DescribeAlarmHistory for high-cpu
      .mockResolvedValueOnce({
        AlarmHistoryItems: [
          { Timestamp: new Date(), HistorySummary: "Alarm changed from OK to ALARM" },
        ],
      });

    const result = await alarmTriageHandler({}, ctx);
    expect(result.content).toContain("high-cpu");
    expect(result.content).toContain("ALARM: 1");
    expect(result.content).toContain("OK: 1");
    expect(result.content).toContain("95.5");
    expect(result.hints.length).toBeGreaterThan(0);
  });

  it("handles no alarms in ALARM state", async () => {
    const ctx = makeCtx();
    ctx.provider.metrics.send
      .mockResolvedValueOnce({ MetricAlarms: [] })
      .mockResolvedValueOnce({ MetricAlarms: [{ StateValue: "OK" }] });

    const result = await alarmTriageHandler({}, ctx);
    expect(result.content).toContain("No alarms currently in ALARM state");
  });
});
