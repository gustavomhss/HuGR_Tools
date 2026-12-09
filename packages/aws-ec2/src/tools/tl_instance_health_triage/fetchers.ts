// Provider calls for aws_ec2_instance_health_triage. Read-only:
// ec2:DescribeInstances, ec2:DescribeInstanceStatus, cloudwatch:GetMetricData,
// Datadog GET /api/v1/query, /api/v1/monitor, /api/v1/events.
import { DescribeInstancesCommand, DescribeInstanceStatusCommand, type EC2Client, type Instance, type InstanceStatus } from "@aws-sdk/client-ec2";
import { GetMetricDataCommand, type CloudWatchClient, type MetricDataQuery } from "@aws-sdk/client-cloudwatch";
import { paginate, withAwsRetry, type Point, type RetryPolicy } from "@hugr-datadog/shared/protocol";
import type { DatadogReader } from "../../adapter/client.js";
import type { CwMetricId, DdEvent, DdMetricId, DdMonitor, SeriesMap } from "./types.js";

export async function fetchInstance(ec2: EC2Client, id: string, retry: RetryPolicy): Promise<{ instance: Instance | undefined; ownerId: string | undefined }> {
  const res = await withAwsRetry(() => ec2.send(new DescribeInstancesCommand({ InstanceIds: [id] })), retry);
  const reservation = (res.Reservations ?? []).find((r) => (r.Instances ?? []).some((i) => i.InstanceId === id)) ?? res.Reservations?.[0];
  return { instance: reservation?.Instances?.find((i) => i.InstanceId === id) ?? reservation?.Instances?.[0], ownerId: reservation?.OwnerId };
}

export async function fetchStatus(ec2: EC2Client, id: string, retry: RetryPolicy): Promise<InstanceStatus | null> {
  const res = await withAwsRetry(() => ec2.send(new DescribeInstanceStatusCommand({ InstanceIds: [id], IncludeAllInstances: true })), retry);
  return (res.InstanceStatuses ?? []).find((s) => s.InstanceId === id) ?? null;
}

const CW_METRICS: Array<{ id: CwMetricId; metric: string; stat: string; burstableOnly?: boolean }> = [
  { id: "cpu_avg", metric: "CPUUtilization", stat: "Average" },
  { id: "cpu_max", metric: "CPUUtilization", stat: "Maximum" },
  { id: "sc_sys", metric: "StatusCheckFailed_System", stat: "Maximum" },
  { id: "sc_inst", metric: "StatusCheckFailed_Instance", stat: "Maximum" },
  { id: "sc_ebs", metric: "StatusCheckFailed_AttachedEBS", stat: "Maximum" },
  { id: "net_in", metric: "NetworkIn", stat: "Sum" },
  { id: "net_out", metric: "NetworkOut", stat: "Sum" },
  { id: "ebs_io_balance", metric: "EBSIOBalance%", stat: "Minimum" },
  { id: "ebs_byte_balance", metric: "EBSByteBalance%", stat: "Minimum" },
  { id: "credit_balance", metric: "CPUCreditBalance", stat: "Minimum", burstableOnly: true },
  { id: "surplus_charged", metric: "CPUSurplusCreditsCharged", stat: "Sum", burstableOnly: true },
];

/** One GetMetricData call (paginated) for every EC2 metric the classifier needs. */
export async function fetchCloudWatch(
  cw: CloudWatchClient,
  id: string,
  window: { startMs: number; endMs: number; periodS: number; burstable: boolean },
  retry: RetryPolicy,
): Promise<SeriesMap> {
  const queries: MetricDataQuery[] = CW_METRICS.filter((m) => window.burstable || !m.burstableOnly).map((m) => ({
    Id: m.id,
    ReturnData: true,
    MetricStat: {
      Metric: { Namespace: "AWS/EC2", MetricName: m.metric, Dimensions: [{ Name: "InstanceId", Value: id }] },
      Period: window.periodS,
      Stat: m.stat,
    },
  }));
  const page = await paginate(
    (token) =>
      withAwsRetry(
        () =>
          cw.send(
            new GetMetricDataCommand({
              MetricDataQueries: queries,
              StartTime: new Date(window.startMs),
              EndTime: new Date(window.endMs),
              ScanBy: "TimestampAscending",
              NextToken: token,
            }),
          ),
        retry,
      ),
    (p) => p.MetricDataResults ?? [],
    (p) => p.NextToken,
    10,
  );
  const out: SeriesMap = {};
  for (const r of page.items) {
    const key = r.Id as CwMetricId;
    const pts = (r.Timestamps ?? []).map((t, i) => ({ t: new Date(t).getTime(), v: Number(r.Values?.[i]) }));
    out[key] = [...(out[key] ?? []), ...pts];
  }
  return out;
}

const DD_QUERIES: Array<{ id: DdMetricId; q: (scope: string) => string; scale: number }> = [
  { id: "dd_cpu_user", q: (s) => `avg:system.cpu.user{${s}}`, scale: 1 },
  { id: "dd_cpu_iowait", q: (s) => `avg:system.cpu.iowait{${s}}`, scale: 1 },
  { id: "dd_cpu_stolen", q: (s) => `avg:system.cpu.stolen{${s}}`, scale: 1 },
  { id: "dd_mem_usable", q: (s) => `avg:system.mem.pct_usable{${s}}`, scale: 100 },
  { id: "dd_disk_in_use", q: (s) => `max:system.disk.in_use{${s}}`, scale: 100 },
  { id: "dd_load_norm", q: (s) => `avg:system.load.norm.1{${s}}`, scale: 1 },
];

interface DdQueryResponse {
  status?: string;
  series?: Array<{ pointlist?: Array<[number, number | null]> }>;
}

/** Datadog metrics query API v1 — one query per metric (partial success allowed). */
export async function fetchDatadogMetrics(dd: DatadogReader, scope: string, fromS: number, toS: number): Promise<{ series: SeriesMap; failed: number }> {
  const settled = await Promise.allSettled(
    DD_QUERIES.map((d) => dd._get<DdQueryResponse>("/v1/query", { from: String(fromS), to: String(toS), query: d.q(scope) })),
  );
  const series: SeriesMap = {};
  let failed = 0;
  settled.forEach((s, i) => {
    const def = DD_QUERIES[i]!;
    if (s.status === "rejected") {
      failed++;
      return;
    }
    const pts: Point[] = [];
    for (const ser of s.value.series ?? []) for (const [t, v] of ser.pointlist ?? []) if (v !== null && Number.isFinite(v)) pts.push({ t, v: v * def.scale });
    series[def.id] = pts;
  });
  if (failed === DD_QUERIES.length) throw (settled[0] as PromiseRejectedResult).reason;
  return { series, failed };
}

export async function fetchDatadogMonitors(dd: DatadogReader, scope: string): Promise<DdMonitor[]> {
  const res = await dd._get<DdMonitor[]>("/v1/monitor", { tags: scope, group_states: "alert,warn,no data" });
  return (Array.isArray(res) ? res : []).filter((m) => /alert|warn|no data/i.test(m.overall_state ?? ""));
}

export async function fetchDatadogEvents(dd: DatadogReader, scope: string, fromS: number, toS: number): Promise<DdEvent[]> {
  const res = await dd._get<{ events?: DdEvent[] }>("/v1/events", { start: String(fromS), end: String(toS), tags: scope });
  return res.events ?? [];
}
