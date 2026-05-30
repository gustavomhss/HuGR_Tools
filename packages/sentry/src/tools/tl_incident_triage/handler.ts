// ─── Imports ─────────────────────────────────────────────────────

import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { SentryClient } from "../../adapter/client.js";
import { IncidentTriageInput } from "./schema.js";
import { validateRequiredString } from "../../adapter/sentry-errors.js";
import type {
  IncidentTriageParams,
  IncidentListItem,
  IncidentDetailResponse,
  IncidentDetailWithRule,
  AlertRuleResponse,
  IncidentSummaryItem,
} from "./types.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/sentry-output.js";
import { noDataError } from "../../adapter/sentry-errors.js";

// ─── Fetch helpers ────────────────────────────────────────────────

async function fetchIncidents(
  ctx: ToolContext<SentryClient>,
  params: { organization_slug: string; limit: number },
): Promise<IncidentListItem[]> {
  return ctx.provider.get<IncidentListItem[]>(
    `/organizations/${params.organization_slug}/incidents/`,
    { limit: String(params.limit) },
  );
}

async function fetchIncidentDetail(
  ctx: ToolContext<SentryClient>,
  params: { organization_slug: string; incident_id: string },
): Promise<IncidentDetailResponse> {
  return ctx.provider.get<IncidentDetailResponse>(
    `/organizations/${params.organization_slug}/incidents/${params.incident_id}/`,
  );
}

async function fetchAlertRule(
  ctx: ToolContext<SentryClient>,
  params: { organization_slug: string; alert_rule_id: string },
): Promise<AlertRuleResponse> {
  return ctx.provider.get<AlertRuleResponse>(
    `/organizations/${params.organization_slug}/alert-rules/${params.alert_rule_id}/`,
  );
}

// ─── Transform helpers ────────────────────────────────────────────

function filterAndSortIncidents(data: IncidentListItem[]): {
  activeIncidents: IncidentListItem[];
  sortedIncidents: IncidentListItem[];
} {
  const activeIncidents = data.filter((inc) => inc.status === 1 || inc.status === 2);
  const sortedIncidents = [...activeIncidents].sort((a, b) => {
    const statusCmp = b.status - a.status;
    return statusCmp !== 0
      ? statusCmp
      : new Date(a.dateStarted).getTime() - new Date(b.dateStarted).getTime();
  });
  return { activeIncidents, sortedIncidents };
}

function computeTriageFields(
  sortedIncidents: IncidentListItem[],
  activeCount: number,
  detail: IncidentDetailResponse,
  alertRuleDetail: AlertRuleResponse | null,
): {
  durationMinutes: number;
  severityLabel: string;
  alertRuleTimeWindowLabel: string;
  incidentListSummary: IncidentSummaryItem[];
  activeCount: number;
} {
  const durationMinutes = Math.floor(
    (Date.now() - new Date(detail.dateStarted).getTime()) / 60000,
  );
  const severityLabel = detail.status === 2 ? "CRITICAL" : "WARNING";
  const alertRuleTimeWindowLabel =
    alertRuleDetail?.timeWindow != null
      ? `${alertRuleDetail.timeWindow}m window`
      : "unknown";
  const incidentListSummary: IncidentSummaryItem[] = sortedIncidents.map((inc) => ({
    id: inc.id,
    title: inc.title ?? inc.alertRule?.name ?? inc.id,
    severityLabel: inc.status === 2 ? "CRITICAL" : "WARNING",
    dateStarted: inc.dateStarted,
  }));
  return { durationMinutes, severityLabel, alertRuleTimeWindowLabel, incidentListSummary, activeCount };
}

// ─── Format helpers ───────────────────────────────────────────────

function buildContent(
  contextLine: string,
  shownSummary: IncidentSummaryItem[],
  detail: IncidentDetailWithRule,
  severityLabel: string,
  durationMinutes: number,
  alertRuleTimeWindowLabel: string,
): string {
  const headers = ["ID", "Title", "Severity", "Started At"];
  const rows: Record<string, string>[] = shownSummary.map((inc) => ({
    "ID": inc.id,
    "Title": inc.title,
    "Severity": inc.severityLabel,
    "Started At": inc.dateStarted,
  }));
  const tableSection = `## Active Incidents\n${formatCSV(headers, rows)}`;

  const detailLines = [
    `ID: ${detail.id}`,
    `Title: ${detail.title ?? detail.alertRule.name}`,
    `Severity: ${severityLabel}`,
    `Duration: ${durationMinutes}m`,
    `Started At: ${detail.dateStarted}`,
    `Detected At: ${detail.dateDetected}`,
    `Projects: ${detail.projects.join(", ")}`,
  ].join("\n");
  const detailSection = `## Incident Detail\n${detailLines}`;

  let ruleSection: string;
  if (detail.alertRuleDetail) {
    const rule = detail.alertRuleDetail;
    const ruleLines = [
      `ID: ${rule.id}`,
      `Name: ${rule.name}`,
      `Aggregate: ${rule.aggregate}`,
      `Time Window: ${alertRuleTimeWindowLabel}`,
      `Threshold: ${rule.threshold}`,
      `Triggers: ${rule.triggers.map((t) => `${t.label}=${t.alertThreshold}`).join(", ")}`,
      `Projects: ${rule.projects.join(", ")}`,
    ].join("\n");
    ruleSection = `## Alert Rule Configuration\n${ruleLines}`;
  } else {
    ruleSection = `## Alert Rule Configuration\nAlert rule detail unavailable`;
  }

  return `${contextLine}\n\n${tableSection}\n\n${detailSection}\n\n${ruleSection}`;
}

// ─── Handler ──────────────────────────────────────────────────────

export const incidentTriageHandler = async (
  rawParams: IncidentTriageParams,
  ctx: ToolContext<SentryClient>,
): Promise<ToolResult & { pagination?: unknown }> => {
  const p = rawParams as Record<string, unknown> | null | undefined;
  validateRequiredString(p, "organization_slug");
  const params = rawParams as unknown as IncidentTriageParams;

  // ── Step 1: Fetch incidents list (c1 — CRITICAL) ───────────────
  const listResponse = await fetchIncidents(ctx, {
    organization_slug: params.organization_slug,
    limit: params.limit,
  });

  // ── Step 2: Transform t1+t2 — filter and sort ─────────────────
  // API returns a plain array (not wrapped in {data: [...]})
  const incidentArray = Array.isArray(listResponse) ? listResponse : (listResponse as any).data ?? [];
  const { activeIncidents, sortedIncidents } = filterAndSortIncidents(incidentArray);

  // t3: extract targetIncidentId — short-circuit if no active incidents
  if (sortedIncidents.length === 0) {
    throw noDataError("Incident", `active incidents for ${params.organization_slug}`);
  }
  const targetIncidentId = params.incident_id ?? sortedIncidents[0]!.identifier;

  // c2: fetch incident detail (CRITICAL)
  const incidentDetail = await fetchIncidentDetail(ctx, {
    organization_slug: params.organization_slug,
    incident_id: targetIncidentId,
  });

  // c3: fetch alert rule (ENRICHMENT — graceful fallback on failure)
  let alertRuleDetail: AlertRuleResponse | null = null;
  try {
    alertRuleDetail = await fetchAlertRule(ctx, {
      organization_slug: params.organization_slug,
      alert_rule_id: incidentDetail.alertRule.id,
    });
  } catch {
    alertRuleDetail = null;
  }

  // t4: merge detail with alert rule
  const mergedDetail: IncidentDetailWithRule = { ...incidentDetail, alertRuleDetail };

  // t5: compute derived fields
  const { durationMinutes, severityLabel, alertRuleTimeWindowLabel, incidentListSummary, activeCount } =
    computeTriageFields(sortedIncidents, activeIncidents.length, incidentDetail, alertRuleDetail);

  // ── Step 3: Format output ──────────────────────────────────────
  const budget = getTokenBudget("concise", ctx.env);
  const maxResults = getMaxResults("concise");
  const total = activeCount;
  const shownSummary = incidentListSummary.slice(0, maxResults);
  const contextLine = `Showing ${activeCount} active incident(s) for ${params.organization_slug} — triaging incident ${targetIncidentId} (${severityLabel}, active for ${durationMinutes}m)`;
  const content = buildContent(contextLine, shownSummary, mergedDetail, severityLabel, durationMinutes, alertRuleTimeWindowLabel);

  const { content: trimmed, pagination } = enforceTokenBudget(
    content, budget, total, shownSummary.length, 0,
  );

  // ── Step 4: Hints ──────────────────────────────────────────────
  const hints: string[] = [
    "Incident status values: 1=Warning, 2=Critical, 3=Resolved/Closed",
    "AlertRule timeWindow is in minutes (e.g., 60 = 1-hour detection window)",
    "dateStarted is the timestamp when the threshold breach was first detected by Sentry",
  ];
  if (severityLabel === "CRITICAL") {
    hints.push("Incident is at CRITICAL severity — threshold breach exceeds the critical trigger level defined on the alert rule");
  }
  if (durationMinutes > 30) {
    hints.push(`Incident has been active for ${durationMinutes} minutes — consider escalating if not already acknowledged`);
  }
  if (activeCount > 1) {
    hints.push(`${activeCount} active incidents detected — triage is focused on the most critical; review all incidents in the Active Incidents table above`);
  }
  if (mergedDetail.alertRuleDetail === null) {
    hints.push("Alert rule detail could not be retrieved — rule configuration is unavailable for this triage session");
  }

  // ── Step 5: Return ─────────────────────────────────────────────
  return { content: trimmed, hints, pagination };
};

void IncidentTriageInput;
