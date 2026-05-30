import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { SentryClient } from "../../adapter/client.js";
import { CronCheckinDiagnosisInput } from "./schema.js";
import { validateRequiredString } from "../../adapter/sentry-errors.js";
import type { CronCheckinDiagnosisParams } from "./types.js";
import type {
  MonitorResponse,
  MonitorSchedule,
  CheckinItem,
  EnvironmentStatusItem,
  ProjectResponse,
  CheckinAnalysis,
  DiagnosisReport,
} from "./types.js";
import { formatCSV } from "../../adapter/sentry-output.js";
import { enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/sentry-output.js";
import { noDataError } from "../../adapter/sentry-errors.js";

// ─── Fetch helpers ────────────────────────────────────────────────

async function fetchMonitor(
  ctx: ToolContext<SentryClient>,
  params: CronCheckinDiagnosisParams,
): Promise<MonitorResponse> {
  return ctx.provider.get<MonitorResponse>(
    `/organizations/${params.organization_slug}/monitors/${params.monitor_slug}/`,
    {},
  );
}

async function fetchCheckins(
  ctx: ToolContext<SentryClient>,
  params: CronCheckinDiagnosisParams,
): Promise<CheckinItem[]> {
  const queryParams: Record<string, string> = {};
  queryParams["limit"] = String(params.limit);
  if (params.environment) queryParams["environment"] = params.environment;
  return ctx.provider.get<CheckinItem[]>(
    `/organizations/${params.organization_slug}/monitors/${params.monitor_slug}/checkins/`,
    queryParams,
  );
}

async function fetchEnvironments(
  ctx: ToolContext<SentryClient>,
  params: CronCheckinDiagnosisParams,
): Promise<EnvironmentStatusItem[]> {
  return ctx.provider.get<EnvironmentStatusItem[]>(
    `/organizations/${params.organization_slug}/monitors/${params.monitor_slug}/environments/`,
    {},
  );
}

async function fetchProject(
  ctx: ToolContext<SentryClient>,
  orgSlug: string,
  projectSlug: string,
): Promise<ProjectResponse> {
  return ctx.provider.get<ProjectResponse>(
    `/projects/${orgSlug}/${projectSlug}/`,
    {},
  );
}

// ─── Config → Schedule adapter ───────────────────────────────────

function extractSchedule(monitor: MonitorResponse): MonitorSchedule {
  // Sentry API puts schedule info inside config, not at the top level
  const cfg = monitor.config;
  if (!cfg) {
    return { type: "unknown", value: "unknown", checkinMargin: 0, maxRuntime: 0, timezone: "UTC" };
  }
  const scheduleValue = Array.isArray(cfg.schedule)
    ? `every ${cfg.schedule[0]} ${cfg.schedule[1]}`
    : String(cfg.schedule ?? "unknown");
  return {
    type: cfg.schedule_type ?? "unknown",
    value: scheduleValue,
    checkinMargin: cfg.checkin_margin ?? 0,
    maxRuntime: cfg.max_runtime ?? 0,
    timezone: cfg.timezone ?? "UTC",
  };
}

// ─── Compute / Sort helpers ───────────────────────────────────────

function sortCheckins(checkins: CheckinItem[]): CheckinItem[] {
  return [...checkins].sort(
    (a, b) => new Date(b.dateCreated).getTime() - new Date(a.dateCreated).getTime(),
  );
}

function computeCheckinAnalysis(
  sortedCheckins: CheckinItem[],
  lastCheckIn: string | null,
): CheckinAnalysis {
  const statusCounts = { ok: 0, missed: 0, error: 0, timeout: 0 };
  for (const ci of sortedCheckins) {
    const s = ci.status as keyof typeof statusCounts;
    if (s in statusCounts) statusCounts[s]++;
  }
  const latestStatus = sortedCheckins.length > 0 ? (sortedCheckins[0]?.status ?? "no_data") : "no_data";
  let missedDurationMinutes: number | null = null;
  if (latestStatus === "missed" && lastCheckIn !== null) {
    missedDurationMinutes = Math.floor(
      (Date.now() - new Date(lastCheckIn).getTime()) / 60000,
    );
  }
  let diagnosis: string;
  if (latestStatus === "ok") diagnosis = "HEALTHY";
  else if (latestStatus === "error") diagnosis = "JOB_ERROR";
  else if (latestStatus === "timeout") diagnosis = "JOB_TIMEOUT";
  else if (latestStatus === "missed") diagnosis = "PING_MISSED";
  else diagnosis = "NO_DATA";
  return { statusCounts, latestStatus, missedDurationMinutes, diagnosis };
}

// ─── Format helpers ───────────────────────────────────────────────

function buildDiagnosisSummaryKV(report: DiagnosisReport): string {
  const lines = [
    `Monitor: ${report.monitorSlug} (${report.monitorName})`,
    `Status: ${report.monitorStatus}`,
    `Diagnosis: ${report.diagnosis}`,
    `Latest Check-in Status: ${report.latestCheckinStatus}`,
    `Missed Duration: ${report.missedDurationMinutes !== null ? `${report.missedDurationMinutes}m` : "N/A"}`,
    `Last Check-in: ${report.lastCheckIn ?? "N/A"}`,
    `Next Check-in: ${report.nextCheckIn ?? "N/A"}`,
    `Project: ${report.project ? `${report.project.name} (${report.project.platform})` : "N/A"}`,
    `Status Counts: ok=${report.statusCounts.ok} missed=${report.statusCounts.missed} error=${report.statusCounts.error} timeout=${report.statusCounts.timeout}`,
  ];
  return lines.join("\n");
}

function buildMonitorConfigKV(report: DiagnosisReport): string {
  const s = report.schedule;
  const lines = [
    `Schedule Type: ${s.type}`,
    `Schedule Value: ${s.value}`,
    `Check-in Margin: ${s.checkinMargin} min`,
    `Max Runtime: ${s.maxRuntime} min`,
    `Timezone: ${s.timezone}`,
  ];
  return lines.join("\n");
}

function buildCheckinTable(checkins: CheckinItem[], maxResults: number): string {
  if (checkins.length === 0) return "No check-in records found.";
  const shown = checkins.slice(0, maxResults);
  const headers = ["Timestamp", "Status", "Duration (s)", "Environment", "Expected At"];
  const rows: Record<string, string>[] = shown.map((ci) => ({
    "Timestamp": ci.dateCreated,
    "Status": ci.status,
    "Duration (s)": ci.duration !== null ? String(ci.duration) : "N/A",
    "Environment": ci.environment ?? "N/A",
    "Expected At": ci.expectedTime ?? "N/A",
  }));
  return formatCSV(headers, rows);
}

function buildEnvironmentTable(envs: EnvironmentStatusItem[], maxResults: number): string {
  if (envs.length === 0) return "No per-environment data available.";
  const shown = envs.slice(0, maxResults);
  const headers = ["Environment", "Status", "Last Check-in", "Next Expected"];
  const rows: Record<string, string>[] = shown.map((e) => ({
    "Environment": e.name,
    "Status": e.status,
    "Last Check-in": e.lastCheckIn ?? "N/A",
    "Next Expected": e.nextCheckIn ?? "N/A",
  }));
  return formatCSV(headers, rows);
}

function buildHints(
  report: DiagnosisReport,
  limit: number,
  degraded: string[],
): string[] {
  const hints: string[] = [
    "Check-in status codes: ok=job completed successfully, missed=no check-in received in time, error=job reported failure exit code, timeout=job exceeded maxRuntime without completing",
    "checkinMargin is the grace period in minutes after the scheduled time before Sentry marks the check-in as missed",
    "maxRuntime is the maximum allowed job execution duration in minutes; exceeding it triggers a timeout status",
    "A missed status may indicate the job did not run OR the SDK ping was dropped — check job scheduler logs and network connectivity to Sentry",
  ];
  if (report.diagnosis === "PING_MISSED") {
    hints.push("Monitor has missed status: the job may have run but failed to reach the Sentry check-in endpoint. Verify SDK instrumentation is active and the DSN is reachable from the job execution environment.");
  }
  if (report.diagnosis === "JOB_ERROR") {
    hints.push(`Job is executing and sending check-ins but reporting an error exit code. ${report.statusCounts.error} error check-in(s) in last ${limit} runs. Investigate job logs for failure reason.`);
  }
  if (report.diagnosis === "JOB_TIMEOUT") {
    hints.push(`Job exceeded maxRuntime of ${report.schedule.maxRuntime} minutes without completing. Check for performance regressions, deadlocks, or infrastructure resource contention.`);
  }
  if (report.missedDurationMinutes !== null && report.missedDurationMinutes > 60) {
    hints.push(`Monitor has been in a non-ok state for ${report.missedDurationMinutes} minutes. Consider escalating if this exceeds your SLA threshold.`);
  }
  if (report.recentCheckins.length === 0) {
    hints.push("No check-in history found for this monitor. This may be a newly created monitor that has not received its first check-in yet.");
  }
  if (degraded.length > 0) {
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable`);
  }
  return hints;
}

// ─── Handler ──────────────────────────────────────────────────────

export const cronCheckinDiagnosisHandler = async (
  rawParams: CronCheckinDiagnosisParams,
  ctx: ToolContext<SentryClient>,
): Promise<ToolResult & { pagination?: unknown }> => {
  const p = rawParams as Record<string, unknown> | null | undefined;
  validateRequiredString(p, "organization_slug");
  validateRequiredString(p, "monitor_slug");
  const params = rawParams as unknown as CronCheckinDiagnosisParams;

  // Step 1: Fetch c1 (CRITICAL, sequential — c4 depends on c1.project.slug)
  const monitor = await fetchMonitor(ctx, params);
  if (!monitor.id) throw noDataError("Monitor", params.monitor_slug);

  // Step 2: Fetch c2, c3, c4 in parallel (c4 null-guarded on project)
  const projectSlug = monitor.project?.slug ?? null;
  const [r2, r3, r4] = await Promise.allSettled([
    fetchCheckins(ctx, params),
    fetchEnvironments(ctx, params),
    projectSlug !== null
      ? fetchProject(ctx, params.organization_slug, projectSlug)
      : Promise.resolve(null),
  ]);

  if (r2.status === "rejected") throw r2.reason as Error;
  const rawCheckins = r2.value;

  const degraded: string[] = [];
  const environmentStatuses = r3.status === "fulfilled" ? r3.value : [];
  if (r3.status === "rejected") degraded.push("Environments");

  const project = r4.status === "fulfilled" ? r4.value : null;
  if (r4.status === "rejected") degraded.push("Project");

  // Step 3: Transform (t2, t3, t4, t5)
  const sortedCheckins = sortCheckins(rawCheckins);
  const analysis = computeCheckinAnalysis(sortedCheckins, monitor.lastCheckIn ?? null);

  const diagnosisReport: DiagnosisReport = {
    monitorId: monitor.id,
    monitorSlug: monitor.slug,
    monitorName: monitor.name,
    monitorStatus: monitor.status,
    schedule: extractSchedule(monitor),
    lastCheckIn: monitor.lastCheckIn ?? null,
    nextCheckIn: monitor.nextCheckIn ?? null,
    diagnosis: analysis.diagnosis,
    latestCheckinStatus: analysis.latestStatus,
    missedDurationMinutes: analysis.missedDurationMinutes,
    statusCounts: analysis.statusCounts,
    recentCheckins: sortedCheckins,
    environments: environmentStatuses,
    project: project !== null
      ? { id: project.id, slug: project.slug, name: project.name, platform: project.platform }
      : null,
  };

  // Step 4: Format output
  const budget = getTokenBudget("concise", ctx.env);
  const maxResults = getMaxResults("concise");

  const contextLine = `Monitor ${diagnosisReport.monitorSlug} (${diagnosisReport.monitorName}) | Status: ${diagnosisReport.monitorStatus} | Diagnosis: ${diagnosisReport.diagnosis}${diagnosisReport.missedDurationMinutes !== null ? ` | Missed for: ${diagnosisReport.missedDurationMinutes}m` : ""}`;

  const content = [
    contextLine,
    "",
    "Diagnosis Summary",
    buildDiagnosisSummaryKV(diagnosisReport),
    "",
    "Monitor Configuration",
    buildMonitorConfigKV(diagnosisReport),
    "",
    "Recent Check-in History",
    buildCheckinTable(sortedCheckins, maxResults),
    "",
    "Per-Environment Status",
    buildEnvironmentTable(environmentStatuses, maxResults),
  ].join("\n");

  const total = Math.max(sortedCheckins.length, 1);
  const shown = Math.min(total, maxResults);
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, total, shown, 0);

  // Step 5: Hints
  const hints = buildHints(diagnosisReport, params.limit, degraded);

  return { content: trimmed, hints, pagination };
};

void CronCheckinDiagnosisInput;
