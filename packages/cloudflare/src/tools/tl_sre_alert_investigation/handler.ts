import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { CloudflareClient } from "../../adapter/client";
import type {
  SreAlertInvestigationParams,
  NotificationPolicy,
  NotificationPolicyMechanisms,
  AlertHistoryEvent,
  ZoneDetail,
  LogpushJobRaw,
  SilenceItem,
  PolicyResponse,
  HistoryResponse,
  ZoneResponse,
  LogpushResponse,
  SilencesResponse,
  FiringStats,
  LogpushStats,
} from "./types.js";
import { formatCSV } from "../../adapter/cloudflare-output.js";
import { enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/cloudflare-output.js";
import { noDataError } from "../../adapter/cloudflare-errors.js";

// ─── Internal types ───────────────────────────────────────────────

interface SummaryData {
  investigationMode: string;
  policy: NotificationPolicy;
  firingStats: FiringStats;
  activeSilences: SilenceItem[];
  silenceCovered: boolean;
  escalationRecommended: boolean;
  zoneAvailable: boolean;
  logpushAvailable: boolean;
}

// ─── Fetch helpers ────────────────────────────────────────────────

async function fetchNotificationPolicy(
  ctx: ToolContext<CloudflareClient>,
  params: SreAlertInvestigationParams,
): Promise<PolicyResponse> {
  return (await ctx.provider.get<PolicyResponse["result"]>(
    `/accounts/${params.account_id}/alerting/v3/policies/${params.policy_id}`,
    {},
  )) as unknown as PolicyResponse;
}

async function fetchAlertHistory(
  ctx: ToolContext<CloudflareClient>,
  params: SreAlertInvestigationParams,
): Promise<HistoryResponse> {
  const query: Record<string, string> = {};
  if (params.history_since) query.since = params.history_since;
  if (params.history_before) query.before = params.history_before;
  return (await ctx.provider.get<HistoryResponse["result"]>(
    `/accounts/${params.account_id}/alerting/v3/history`,
    query,
  )) as unknown as HistoryResponse;
}

async function fetchZone(
  ctx: ToolContext<CloudflareClient>,
  zoneId: string,
): Promise<ZoneResponse> {
  return (await ctx.provider.get<ZoneResponse["result"]>(
    `/zones/${zoneId}`,
    {},
  )) as unknown as ZoneResponse;
}

async function fetchLogpushJobs(
  ctx: ToolContext<CloudflareClient>,
  zoneId: string,
): Promise<LogpushResponse> {
  return (await ctx.provider.get<LogpushResponse["result"]>(
    `/zones/${zoneId}/logpush/jobs`,
    {},
  )) as unknown as LogpushResponse;
}

async function fetchSilences(
  ctx: ToolContext<CloudflareClient>,
  params: SreAlertInvestigationParams,
): Promise<SilencesResponse> {
  return (await ctx.provider.get<SilencesResponse["result"]>(
    `/accounts/${params.account_id}/alerting/v3/silences`,
    {},
  )) as unknown as SilencesResponse;
}

// ─── Compute helpers ──────────────────────────────────────────────

function computeMechanismCount(mechanisms: NotificationPolicyMechanisms): number {
  return (mechanisms?.email?.length ?? 0)
    + (mechanisms?.pagerduty?.length ?? 0)
    + (mechanisms?.webhooks?.length ?? 0);
}

function computeFiringStats(events: AlertHistoryEvent[], alertType: string): FiringStats {
  const now = Date.now();
  const filtered = events
    .filter((e) => e.alert_type === alertType)
    .sort((a, b) => Date.parse(b.sent) - Date.parse(a.sent));
  return {
    events: filtered,
    firingCount1h: filtered.filter((e) => Date.parse(e.sent) >= now - 3_600_000).length,
    firingCount24h: filtered.filter((e) => Date.parse(e.sent) >= now - 86_400_000).length,
  };
}

function computeLogpushStats(jobs: LogpushJobRaw[]): LogpushStats {
  const withError = jobs.map((j) => ({ ...j, has_error: Boolean(j.last_error) }));
  return {
    jobs: withError,
    disabledCount: withError.filter((j) => !j.enabled).length,
    errorCount: withError.filter((j) => j.has_error).length,
  };
}

function filterActiveSilences(silences: SilenceItem[], alertType: string): SilenceItem[] {
  const now = Date.now();
  return silences.filter(
    (s) =>
      Date.parse(s.starts_at) <= now &&
      Date.parse(s.ends_at) >= now &&
      s.suppresses.some((sup) => sup.type === alertType),
  );
}

function deriveInvestigationMode(
  zoneHealth: ZoneDetail | null,
  logpushStats: LogpushStats | null,
): string {
  if (zoneHealth !== null && logpushStats !== null) return "log_pipeline_investigation";
  if (zoneHealth !== null) return "zone_health_investigation";
  return "p1_alert_triage";
}

// ─── Format helpers ───────────────────────────────────────────────

function formatPolicySection(policy: NotificationPolicy, mechanismCount: number): string {
  const m = policy.mechanisms;
  return [
    "## Policy Configuration",
    `ID: ${policy.id}`,
    `Name: ${policy.name}`,
    `Description: ${policy.description ?? "N/A"}`,
    `Enabled: ${policy.enabled}`,
    `Alert Type: ${policy.alert_type}`,
    `Mechanisms: ${mechanismCount} (email: ${m?.email?.length ?? 0}, pagerduty: ${m?.pagerduty?.length ?? 0}, webhooks: ${m?.webhooks?.length ?? 0})`,
    `Created: ${policy.created}`,
    `Modified: ${policy.modified}`,
  ].join("\n");
}

function formatHistorySection(events: AlertHistoryEvent[]): string {
  const maxRows = getMaxResults("concise");
  const shown = events.slice(0, maxRows);
  const headers = ["Timestamp", "Alert Type", "Description"];
  const rows: Record<string, string>[] = shown.map((e) => ({
    "Timestamp": e.sent,
    "Alert Type": e.alert_type,
    "Description": e.description ?? "",
  }));
  const body =
    rows.length > 0
      ? formatCSV(headers, rows)
      : "No firing history in the queried window";
  return `## Alert Firing History (${events.length} events)\n${body}`;
}

function formatZoneSection(zoneHealth: ZoneDetail | null): string {
  if (!zoneHealth) {
    return "## Zone Health\nUnavailable (zone data could not be retrieved)";
  }
  const isHealthy = zoneHealth.status === "active" && !zoneHealth.paused;
  return [
    "## Zone Health",
    `ID: ${zoneHealth.id}`,
    `Name: ${zoneHealth.name}`,
    `Status: ${zoneHealth.status}`,
    `Paused: ${zoneHealth.paused}`,
    `Healthy: ${isHealthy}`,
    `Type: ${zoneHealth.type}`,
    `Plan: ${zoneHealth.plan?.name ?? "N/A"}`,
    `Name Servers: ${zoneHealth.name_servers?.join(", ") ?? "N/A"}`,
    `Modified: ${zoneHealth.modified_on}`,
  ].join("\n");
}

function formatLogpushSection(logpushStats: LogpushStats | null): string {
  if (!logpushStats) {
    return "## Logpush Jobs\nUnavailable (logpush data could not be retrieved)";
  }
  if (logpushStats.jobs.length === 0) {
    return "## Logpush Jobs\nNo logpush jobs found";
  }
  const headers = ["Job ID", "Name", "Dataset", "Destination", "Enabled", "Last Complete", "Error"];
  const maxRows = getMaxResults("concise");
  const shown = logpushStats.jobs.slice(0, maxRows);
  const rows: Record<string, string>[] = shown.map((j) => ({
    "Job ID": String(j.id),
    "Name": j.name ?? "",
    "Dataset": j.dataset ?? "",
    "Destination": j.destination_conf ?? "",
    "Enabled": String(j.enabled),
    "Last Complete": j.last_complete ?? "N/A",
    "Error": j.error_message ?? (j.has_error ? (j.last_error ?? "") : ""),
  }));
  const { disabledCount, errorCount } = logpushStats;
  return (
    `## Logpush Jobs (${logpushStats.jobs.length} total, ${disabledCount} disabled, ${errorCount} errored)\n` +
    formatCSV(headers, rows)
  );
}

function formatSilencesSection(activeSilences: SilenceItem[], alertType: string): string {
  const headers = ["Silence ID", "Name", "Alert Types", "Starts At", "Ends At"];
  const rows: Record<string, string>[] = activeSilences.map((s) => ({
    "Silence ID": s.id,
    "Name": s.name,
    "Alert Types": s.suppresses.map((sup) => sup.type).join(", "),
    "Starts At": s.starts_at,
    "Ends At": s.ends_at,
  }));
  const body =
    rows.length > 0
      ? formatCSV(headers, rows)
      : `No active silences covering alert type ${alertType}`;
  return `## Active Silences (${activeSilences.length} matching ${alertType})\n${body}`;
}

function formatSummarySection(data: SummaryData): string {
  return [
    "## Investigation Summary",
    `Mode: ${data.investigationMode}`,
    `Policy Enabled: ${data.policy.enabled}`,
    `Alert Type: ${data.policy.alert_type}`,
    `Firings (1h): ${data.firingStats.firingCount1h}`,
    `Firings (24h): ${data.firingStats.firingCount24h}`,
    `Active Silences: ${data.activeSilences.length}`,
    `Silence Covered: ${data.silenceCovered}`,
    `Escalation Recommended: ${data.escalationRecommended}`,
    `Zone Available: ${data.zoneAvailable}`,
    `Logpush Available: ${data.logpushAvailable}`,
  ].join("\n");
}

function buildHints(
  policy: NotificationPolicy,
  params: SreAlertInvestigationParams,
  firingStats: FiringStats,
  activeSilences: SilenceItem[],
  logpushStats: LogpushStats | null,
  zoneHealth: ZoneDetail | null,
  degraded: string[],
): string[] {
  const hints: string[] = [
    "Notification history records alert delivery events, not metric threshold breach values — use separate Cloudflare Analytics API calls to assess breach magnitude",
    "Zone status values: active, pending, initializing, moved, deleted, deactivated — only status='active' with paused=false indicates a healthy zone",
    "PagerDuty incident context (runbook URL, on-call schedule, incident ID) is external to the Cloudflare API and must be supplied by the user",
  ];
  if (!policy.enabled) {
    hints.push(
      `Policy ${params.policy_id} is currently DISABLED — alert will not fire even if the threshold is breached`,
    );
  }
  if (activeSilences.length > 0) {
    hints.push(
      `${activeSilences.length} active silence(s) currently suppressing alerts of type ${policy.alert_type} — notifications are muted during this window`,
    );
  }
  if (firingStats.firingCount24h > 5) {
    hints.push(
      `Policy fired ${firingStats.firingCount24h} times in the last 24 hours — possible flapping or sustained incident condition`,
    );
  }
  if (firingStats.firingCount1h === 0 && firingStats.firingCount24h > 0) {
    hints.push(
      `No firings in the last hour but ${firingStats.firingCount24h} firing(s) in the last 24h — alert may have resolved or entered a quiet period`,
    );
  }
  if (logpushStats && logpushStats.disabledCount > 0) {
    hints.push(
      `${logpushStats.disabledCount} logpush job(s) are currently disabled — log delivery to downstream destinations may be interrupted`,
    );
  }
  if (zoneHealth && zoneHealth.status !== "active") {
    hints.push(`Zone status is '${zoneHealth.status}' — zone may not be serving traffic normally`);
  }
  if (degraded.length > 0) {
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable`);
  }
  return hints;
}

// ─── Handler ──────────────────────────────────────────────────────

export const sreAlertInvestigationHandler = async (
  params: SreAlertInvestigationParams,
  ctx: ToolContext<CloudflareClient>,
): Promise<ToolResult> => {

  // Step 1: critical fetch — halt on failure
  const policyResp = await fetchNotificationPolicy(ctx, params);
  const policy = policyResp.result;
  if (!policy) throw noDataError("Notification", `policy ${params.policy_id}`);

  // Step 2: parallel enrichment fetches
  const hasZone = Boolean(params.zone_id);
  const [histRes, zoneRes, silRes] = await Promise.allSettled([
    fetchAlertHistory(ctx, params),
    hasZone ? fetchZone(ctx, params.zone_id!) : Promise.resolve(null),
    fetchSilences(ctx, params),
  ]);

  const histData = histRes.status === "fulfilled" ? (histRes.value as HistoryResponse | null) : null;
  const zoneData = zoneRes.status === "fulfilled" ? (zoneRes.value as ZoneResponse | null) : null;
  const silData = silRes.status === "fulfilled" ? (silRes.value as SilencesResponse | null) : null;

  const degraded: string[] = [];
  if (histRes.status === "rejected") degraded.push("AlertHistory");
  if (hasZone && zoneRes.status === "rejected") degraded.push("Zone");
  if (silRes.status === "rejected") degraded.push("Silences");

  // Step 3: conditional c4 fetch — depends on zone success
  let logpushData: LogpushResponse | null = null;
  if (hasZone && zoneData?.result) {
    const [lpRes] = await Promise.allSettled([fetchLogpushJobs(ctx, params.zone_id!)]);
    if (lpRes.status === "fulfilled") {
      logpushData = lpRes.value as LogpushResponse;
    } else {
      degraded.push("LogpushJobs");
    }
  }

  // Step 4: transformations (t1-t6)
  const mechanismCount = computeMechanismCount(policy.mechanisms);
  const firingStats = computeFiringStats(histData?.result ?? [], policy.alert_type);
  const zoneHealth = zoneData?.result ?? null;
  const logpushStats =
    hasZone && zoneHealth ? computeLogpushStats(logpushData?.result ?? []) : null;
  const activeSilences = filterActiveSilences(silData?.result ?? [], policy.alert_type);
  const investigationMode = deriveInvestigationMode(zoneHealth, logpushStats);
  const silenceCovered = activeSilences.length > 0;
  const escalationRecommended = policy.enabled && firingStats.firingCount1h > 0 && !silenceCovered;

  // Step 5: format output
  const budget = getTokenBudget("concise", ctx.env);
  const sections: string[] = [
    formatPolicySection(policy, mechanismCount),
    formatHistorySection(firingStats.events),
  ];
  if (hasZone) sections.push(formatZoneSection(zoneHealth));
  if (hasZone) sections.push(formatLogpushSection(logpushStats));
  sections.push(formatSilencesSection(activeSilences, policy.alert_type));
  sections.push(
    formatSummarySection({
      investigationMode,
      policy,
      firingStats,
      activeSilences,
      silenceCovered,
      escalationRecommended,
      zoneAvailable: zoneHealth !== null,
      logpushAvailable: logpushStats !== null,
    }),
  );

  const contextLine = `Investigating policy ${params.policy_id} (${policy.alert_type}) — mode: ${investigationMode} — ${firingStats.firingCount24h} firing(s) in 24h`;
  const rawContent = [contextLine, ...sections].join("\n\n");

  const totalItems =
    firingStats.events.length +
    (logpushStats?.jobs.length ?? 0) +
    activeSilences.length;
  const maxRows = getMaxResults("concise");
  const shownItems =
    Math.min(firingStats.events.length, maxRows) +
    (logpushStats ? Math.min(logpushStats.jobs.length, maxRows) : 0) +
    activeSilences.length;
  const { content: trimmed, pagination } = enforceTokenBudget(
    rawContent, budget, totalItems, shownItems, 0);

  // Step 6: hints
  const hints = buildHints(
    policy,
    params,
    firingStats,
    activeSilences,
    logpushStats,
    zoneHealth,
    degraded,
  );

  return { content: trimmed, hints, pagination };
};
