// Incident-protocol tests for aws_cloudwatch_alarm_triage: cascade happy path, degraded paths, abort, all-clear.

import { describe, it, expect, vi } from "vitest";
import { InMemoryFingerprintStore, type ApmSignalSource, type EdgeSignalSource, type Point } from "@hugr-datadog/shared/incident/protocol";
import { alarmTriageHandler } from "./handler.js";
import { breachOnset, layerOf } from "./verdict.js";

vi.mock("@aws-sdk/client-cloudwatch", () => {
  const cmd = (kind: string) => vi.fn(function (this: Record<string, unknown>, input: Record<string, unknown>) { this.kind = kind; this.input = input; });
  return {
    CloudWatchClient: vi.fn(function () {}),
    DescribeAlarmsCommand: cmd("alarms"),
    DescribeAlarmHistoryCommand: cmd("history"),
    GetMetricDataCommand: cmd("metric"),
  };
});

const M = 60_000;
const NOW = Date.parse("2026-12-08T15:00:00Z");
const RDS_ONSET = NOW - 35 * M;
const ALB_ONSET = NOW - 31 * M;
const ARN = (n: string) => `arn:aws:cloudwatch:sa-east-1:123456789012:alarm:${n}`;

const RDS = { AlarmName: "rds-orders-cpu", AlarmArn: ARN("rds-orders-cpu"), StateValue: "ALARM", MetricName: "CPUUtilization", Namespace: "AWS/RDS", Statistic: "Average", Threshold: 80, ComparisonOperator: "GreaterThanThreshold", Period: 60, Dimensions: [{ Name: "DBInstanceIdentifier", Value: "orders-db" }], StateUpdatedTimestamp: new Date(RDS_ONSET + 3 * M) };
const ALB = { AlarmName: "alb-5xx", AlarmArn: ARN("alb-5xx"), StateValue: "ALARM", MetricName: "HTTPCode_Target_5XX_Count", Namespace: "AWS/ApplicationELB", Statistic: "Sum", Threshold: 10, ComparisonOperator: "GreaterThanThreshold", Period: 60, Dimensions: [{ Name: "LoadBalancer", Value: "app/web/abc" }], StateUpdatedTimestamp: new Date(ALB_ONSET + 2 * M) };

const metric = (onset: number, hi: number, lo: number) => {
  const ts = Array.from({ length: 360 }, (_, i) => NOW - (i + 1) * M); // newest first, like CloudWatch
  return { MetricDataResults: [{ Id: "m1", Timestamps: ts.map((t) => new Date(t)), Values: ts.map((t) => (t >= onset ? hi : lo)) }] };
};

function provider(opts: { failAlarms?: boolean; failMetric?: string; none?: boolean } = {}) {
  return {
    metrics: {
      send: vi.fn(async (c: { kind: string; input: Record<string, unknown> }) => {
        if (c.kind === "alarms") {
          if (opts.failAlarms && c.input.StateValue === "ALARM") throw new Error("AccessDenied");
          if (opts.none) return { MetricAlarms: c.input.StateValue ? [] : [{ StateValue: "OK" }, { StateValue: "INSUFFICIENT_DATA" }] };
          return { MetricAlarms: c.input.StateValue ? [ALB, RDS] : [ALB, RDS, { StateValue: "OK" }] };
        }
        const name = c.kind === "history" ? c.input.AlarmName : (c.input as { MetricDataQueries: Array<{ MetricStat: { Metric: { MetricName: string } } }> }).MetricDataQueries[0]!.MetricStat.Metric.MetricName;
        if (c.kind === "metric") {
          if (opts.failMetric === name) throw new Error("Throttling");
          return name === "CPUUtilization" ? metric(RDS_ONSET, 97.2, 35) : metric(ALB_ONSET, 120, 1);
        }
        return { AlarmHistoryItems: [{ Timestamp: new Date(NOW - 30 * M), HistorySummary: "Alarm updated from OK to ALARM" }] };
      }),
    },
    logs: { send: vi.fn() },
  };
}

const series = (onset: number, hi: number, lo: number): Point[] => Array.from({ length: 360 }, (_, i) => ({ t: NOW - 360 * M + i * M, v: NOW - 360 * M + i * M >= onset ? hi : lo }));
const edge: EdgeSignalSource = {
  statusSeries: async () => ({ total: series(0, 1000, 1000), edge5xx: series(ALB_ONSET, 60, 0), origin5xx: series(ALB_ONSET, 60, 0), edgeOnly5xx: series(0, 0, 0), totalRequests: 0, total5xx: 0, byStatus: {}, top5xxColos: [], top5xxCountries: [], top5xxPaths: [] }),
  rayLookup: async () => [],
};
const apm: ApmSignalSource = { errorSeries: async () => ({ errors: series(ALB_ONSET, 50, 0), hits: series(0, 1000, 1000), totalErrors: 0, totalHits: 0, queries: { errors: "e", hits: "h" } }), findTraces: async () => [] };

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const ctx = (extras: Record<string, unknown>, p = provider()): any => ({
  provider: p, clock: { now: () => NOW }, user: { id: "u", tier: "enterprise" }, env: { HUGR_USD_PER_REQUEST: "0.01" },
  extras: { fingerprintStore: new InMemoryFingerprintStore(), ...extras },
});
const ARGS = { hours: 6, limit: 20, correlate: { cloudflare_zone_id: "0123456789abcdef0123456789abcdef", datadog_service: "web" } };

describe("aws_cloudwatch_alarm_triage — incident protocol", () => {
  it("helpers: layer mapping and trailing breach onset", () => {
    expect(layerOf("AWS/RDS")).toBe("DATABASE");
    expect(layerOf("AWS/ApplicationELB")).toBe("LOAD_BALANCER");
    expect(breachOnset([{ t: 1, v: 90 }, { t: 2, v: 10 }, { t: 3, v: 90 }, { t: 4, v: 95 }], 80, "GreaterThanThreshold")).toBe(3);
    expect(breachOnset([{ t: 1, v: 5 }], 10, "LessThanThreshold")).toBe(1);
    expect(breachOnset([{ t: 1, v: 50 }], 80, "GreaterThanThreshold")).toBeNull();
  });

  it("happy path: CASCADE with RDS as first mover, ALB as symptom, impact from 5xx Sum, layer command", async () => {
    const out = await alarmTriageHandler(ARGS as never, ctx({ incidentSources: { edge, apm } }));
    const d = out.hints![0]!;
    expect(d).toMatch(/^CASCADE: 2 alarm\(s\) firing/);
    expect(d).toContain("first mover rds-orders-cpu (DATABASE");
    expect(d).toContain("breaching since 2026-12-08 14:25Z (35 min)");
    expect(d).toContain("alb-5xx (+4 min)");
    expect(d).toMatch(/\$37\d|\$3\.7k|\$37/);
    expect(out.content).toContain("## SKILL");
    expect(out.content).toContain("aws rds describe-events --source-identifier 'orders-db' --source-type db-instance --duration 360 --region sa-east-1");
    expect(out.content).toContain("All signals available");
  });

  it("degraded: no cross-system sources and a failed GetMetricData → penalties listed, verdict still produced", async () => {
    const out = await alarmTriageHandler({ hours: 6, limit: 20 } as never, ctx({}, provider({ failMetric: "CPUUtilization" })));
    expect(out.content).toMatch(/cloudflare_edge[^\n]*−0\.15/);
    expect(out.content).toMatch(/datadog_apm[^\n]*−0\.15/);
    expect(out.content).toMatch(/cw_metric:rds-orders-cpu[^\n]*−0\.05/);
    expect(out.hints![0]).toMatch(/first mover rds-orders-cpu/); // onset from StateUpdatedTimestamp still orders it first
    expect(out.content).toContain("Close the blind spot");
  });

  it("aborts (never 'all clear') when DescribeAlarms ALARM fails", async () => {
    await expect(alarmTriageHandler(ARGS as never, ctx({}, provider({ failAlarms: true })))).rejects.toThrow(/UNKNOWN/);
  });

  it("all clear flags INSUFFICIENT_DATA blind spots with a command", async () => {
    const out = await alarmTriageHandler(ARGS as never, ctx({}, provider({ none: true })));
    expect(out.hints![0]).toMatch(/^ALL_CLEAR: 0 of 2 .*1 INSUFFICIENT_DATA/);
    expect(out.content).toContain("aws cloudwatch describe-alarms --state-value INSUFFICIENT_DATA");
  });

  it("memory: repeated incident matches", async () => {
    const store = new InMemoryFingerprintStore();
    await alarmTriageHandler(ARGS as never, ctx({ incidentSources: { edge, apm }, fingerprintStore: store }));
    const out = await alarmTriageHandler(ARGS as never, ctx({ incidentSources: { edge, apm }, fingerprintStore: store }));
    expect(out.content).toMatch(/Memory[\s\S]{0,40}(match|seen)/i);
  });
});
