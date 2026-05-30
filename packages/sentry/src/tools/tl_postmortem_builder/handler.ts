// ─── Imports ─────────────────────────────────────────────────────

import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { SentryClient } from "../../adapter/client.js";
import { PostmortemBuilderInput } from "./schema.js";
import type {
  PostmortemBuilderParams,
  IncidentResponse,
  ActivityEntry,
  AlertRuleResponse,
  AlertRuleDetails,
} from "./types.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/sentry-output.js";
import { noDataError, validateRequiredString } from "../../adapter/sentry-errors.js";

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchIncident(
  ctx: ToolContext<SentryClient>,
  params: { organization_slug: string; incident_id: string },
): Promise<IncidentResponse> {
  return ctx.provider.get<IncidentResponse>(
    `/organizations/${params.organization_slug}/incidents/${params.incident_id}/`,
  );
}

async function fetchIncidentActivity(
  ctx: ToolContext<SentryClient>,
  params: { organization_slug: string; incident_id: string },
): Promise<ActivityEntry[]> {
  return ctx.provider.get<ActivityEntry[]>(
    `/organizations/${params.organization_slug}/incidents/${params.incident_id}/activity/`,
  );
}

async function fetchAlertRule(
  ctx: ToolContext<SentryClient>,
  params: { organization_slug: string; alert_rule_id: string },
): Promise<AlertRuleResponse | null> {
  try {
    return await ctx.provider.get<AlertRuleResponse>(
      `/organizations/${params.organization_slug}/alert-rules/${params.alert_rule_id}/`,
    );
  } catch {
    return null;
  }
}

// ─── Compute / Derive helpers ────────────────────────────────────

function computeDurationMinutes(dateStarted: string, dateClosed: string | null): number | null {
  if (dateClosed === null) return null;
  return Math.round(
    (new Date(dateClosed).getTime() - new Date(dateStarted).getTime()) / 60000,
  );
}

function deriveAlertRuleDetails(
  incident: IncidentResponse,
  alertRule: AlertRuleResponse | null,
): AlertRuleDetails {
  if (alertRule === null) {
    return {
      name: incident.alertRule.name,
      aggregate: "N/A",
      timeWindow: null,
      threshold: null,
      projects: [],
    };
  }
  return {
    name: alertRule.name,
    aggregate: alertRule.aggregate,
    timeWindow: alertRule.timeWindow,
    threshold: alertRule.threshold,
    projects: alertRule.projects,
  };
}

function buildSummarySection(incident: IncidentResponse, durationMinutes: number | null): string {
  const lines = [
    "## Incident Summary",
    `ID: ${incident.id}`,
    `Title: ${incident.title}`,
    `Status: ${incident.status}`,
    `Started: ${incident.dateStarted}`,
    `Detected: ${incident.dateDetected}`,
    `Closed: ${incident.dateClosed ?? "Open"}`,
  ];
  if (durationMinutes !== null) lines.push(`Duration: ${durationMinutes} minutes`);
  return lines.join("\n");
}

function buildAlertRuleSection(details: AlertRuleDetails): string {
  const lines = [
    "## Triggering Alert Rule",
    `Name: ${details.name}`,
    `Aggregate: ${details.aggregate}`,
  ];
  if (details.timeWindow !== null) lines.push(`Time Window: ${details.timeWindow} minutes`);
  if (details.threshold !== null) lines.push(`Threshold: ${details.threshold}`);
  if (details.projects.length > 0) lines.push(`Projects: ${details.projects.join(", ")}`);
  return lines.join("\n");
}

function buildHints(
  activityCount: number,
  durationMinutes: number | null,
  alertRuleDetails: AlertRuleDetails,
  degraded: string[],
): string[] {
  const hints: string[] = [
    "Incident status values: 1=Open, 2=Resolved, 3=Closed.",
    "Activity type values: 1=Comment, 2=Status change. System-generated entries have user=null and are excluded by default.",
    "AlertRule timeWindow is in minutes (e.g., 60 = 1-hour detection window).",
  ];
  if (activityCount === 0) {
    hints.push(
      "No human responder actions found. Set include_system_activity: true to include system-generated activity entries.",
    );
  }
  if (durationMinutes !== null && durationMinutes > 60) {
    hints.push(
      `Incident duration was ${durationMinutes} minutes — review timeline for escalation points and handoff gaps.`,
    );
  }
  if (alertRuleDetails.aggregate === "N/A") {
    hints.push(
      "Alert rule details could not be retrieved. The triggering rule may have been deleted after the incident resolved.",
    );
  }
  if (degraded.length > 0) {
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable`);
  }
  return hints;
}

// ─── Handler ─────────────────────────────────────────────────────

export const postmortemBuilderHandler = async (
  rawParams: PostmortemBuilderParams,
  ctx: ToolContext<SentryClient>,
): Promise<ToolResult & { pagination?: unknown }> => {
  const p = rawParams as Record<string, unknown> | null | undefined;
  validateRequiredString(p, "organization_slug");
  validateRequiredString(p, "incident_id");
  const params = rawParams as unknown as PostmortemBuilderParams;

  // ── Step 1: Fetch incident + activity in parallel (c1, c2) ────
  const [r1, r2] = await Promise.allSettled([
    fetchIncident(ctx, params),
    fetchIncidentActivity(ctx, params),
  ]);

  if (r1.status === "rejected") {
    throw noDataError("Incident", `incident ${params.incident_id}`);
  }
  const incident = r1.value;

  const degraded: string[] = [];
  const activity = r2.status === "fulfilled" ? r2.value : [];
  if (r2.status === "rejected") degraded.push("IncidentActivity");

  // c3: fetch alert rule — ENRICHMENT, sequential after c1
  const alertRule = await fetchAlertRule(ctx, {
    organization_slug: params.organization_slug,
    alert_rule_id: incident.alertRule.id,
  });

  // ── Step 2: Transform ─────────────────────────────────────────
  const durationMinutes = computeDurationMinutes(incident.dateStarted, incident.dateClosed);

  // t2: filter system activity if not requested
  const filteredActivity = params.include_system_activity
    ? activity
    : activity.filter((e) => e.user !== null);

  // t3: sort by dateCreated ASC
  const sortedTimeline = [...filteredActivity].sort((a, b) =>
    a.dateCreated.localeCompare(b.dateCreated),
  );

  // t4: merge with alert rule details
  const alertRuleDetails = deriveAlertRuleDetails(incident, alertRule);
  const activityCount = sortedTimeline.length;

  // ── Step 3: Format output ─────────────────────────────────────
  const budget = getTokenBudget("concise", ctx.env);
  const maxResults = getMaxResults("concise");
  const total = sortedTimeline.length;
  const shown = sortedTimeline.slice(0, maxResults);

  const headers = ["Timestamp", "Actor", "Type", "Note"];
  const rows: Record<string, string>[] = shown.map((e) => ({
    "Timestamp": e.dateCreated,
    "Actor": e.user?.name ?? "System",
    "Type": String(e.type),
    "Note": e.comment ?? "",
  }));

  const contextLine = `Postmortem for incident #${params.incident_id} — ${activityCount} responder actions recorded`;
  const content = [
    contextLine,
    "",
    buildSummarySection(incident, durationMinutes),
    "",
    buildAlertRuleSection(alertRuleDetails),
    "",
    `## Responder Timeline\n\n${formatCSV(headers, rows)}`,
  ].join("\n");

  const { content: trimmed, pagination } = enforceTokenBudget(
    content, budget, total, shown.length, 0,
  );

  // ── Step 4: Hints ─────────────────────────────────────────────
  const hints = buildHints(activityCount, durationMinutes, alertRuleDetails, degraded);

  return { content: trimmed, hints, pagination };
};

void PostmortemBuilderInput;
