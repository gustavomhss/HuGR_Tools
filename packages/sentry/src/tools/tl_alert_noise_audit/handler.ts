import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { SentryClient } from "../../adapter/client.js";
import { AlertNoiseAuditInput } from "./schema.js";
import { validateRequiredString } from "../../adapter/sentry-errors.js";
import type {
  AlertNoiseAuditParams,
  AlertRuleItem,
  IncidentItem,
  EnrichedRule,
  AlertRuleFullConfig,
  TriggerItem,
  NoiseSummary,
} from "./types.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/sentry-output.js";
import { noDataError } from "../../adapter/sentry-errors.js";

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchAlertRules(
  ctx: ToolContext<SentryClient>,
  params: { organization_slug: string; project_ids: string[] },
): Promise<AlertRuleItem[]> {
  const queryParams: Record<string, string> = {};
  if (params.project_ids && params.project_ids.length > 0) {
    queryParams["project"] = params.project_ids.join(",");
  }
  return ctx.provider.get<AlertRuleItem[]>(
    `/organizations/${params.organization_slug}/alert-rules/`,
    queryParams,
  );
}

async function fetchIncidents(
  ctx: ToolContext<SentryClient>,
  params: { organization_slug: string; lookback_days: number },
): Promise<IncidentItem[]> {
  const startTime = new Date(Date.now() - params.lookback_days * 86400000).toISOString();
  const queryParams: Record<string, string> = { startTime };
  return ctx.provider.get<IncidentItem[]>(
    `/organizations/${params.organization_slug}/incidents/`,
    queryParams,
  );
}

async function fetchTopRuleDetail(
  ctx: ToolContext<SentryClient>,
  params: { organization_slug: string; alert_rule_id: string },
): Promise<AlertRuleFullConfig | null> {
  try {
    return await ctx.provider.get<AlertRuleFullConfig>(
      `/organizations/${params.organization_slug}/alert-rules/${params.alert_rule_id}/`,
    );
  } catch {
    return null;
  }
}

async function fetchTriggers(
  ctx: ToolContext<SentryClient>,
  params: { organization_slug: string; alert_rule_id: string },
): Promise<TriggerItem[]> {
  try {
    return await ctx.provider.get<TriggerItem[]>(
      `/organizations/${params.organization_slug}/alert-rules/${params.alert_rule_id}/triggers/`,
    );
  } catch {
    return [];
  }
}

// ─── Compute helpers ─────────────────────────────────────────────

function computeIncidentMap(incidents: IncidentItem[]): Map<string, number> {
  const map = new Map<string, number>();
  for (const inc of incidents) {
    if (!inc.alertRule) continue;
    map.set(inc.alertRule.id, (map.get(inc.alertRule.id) ?? 0) + 1);
  }
  return map;
}

function buildSummary(
  alertRules: AlertRuleItem[],
  windowedIncidents: IncidentItem[],
  sortedRules: EnrichedRule[],
  params: AlertNoiseAuditParams,
): NoiseSummary {
  const totalIncidents = windowedIncidents.length;
  return {
    totalRules: alertRules.length,
    totalIncidents,
    rulesWithIncidents: sortedRules.filter((r) => r.incidentCount > 0).length,
    silentRulesCount: sortedRules.filter((r) => r.incidentCount === 0).length,
    topRuleIncidentPct: totalIncidents > 0
      ? ((sortedRules[0]?.incidentCount ?? 0) / totalIncidents) * 100
      : 0,
    analysisWindowDays: params.lookback_days,
    organizationSlug: params.organization_slug,
  };
}

function formatSummaryKV(summary: NoiseSummary): string {
  return [
    `Organization: ${summary.organizationSlug}`,
    `Analysis Window: ${summary.analysisWindowDays} days`,
    `Total Alert Rules: ${summary.totalRules}`,
    `Total Incidents: ${summary.totalIncidents}`,
    `Rules With Incidents: ${summary.rulesWithIncidents}`,
    `Silent Rules (zero incidents): ${summary.silentRulesCount}`,
    `Top Rule Incident %: ${summary.topRuleIncidentPct.toFixed(1)}%`,
  ].join("\n");
}

function formatTopRuleConfigKV(rule: EnrichedRule): string {
  if (!rule.fullConfig) return "";
  const cfg = rule.fullConfig;
  const lines = [
    `## Top Rule Configuration: ${cfg.name}`,
    `ID: ${cfg.id}`,
    `Aggregate: ${cfg.aggregate}`,
    `Time Window: ${cfg.timeWindow} min`,
    `Threshold: ${cfg.threshold}`,
    `Resolve Threshold: ${cfg.resolveThreshold}`,
    `Projects: ${cfg.projects.join(", ")}`,
    `Created: ${cfg.dateCreated}`,
    `Modified: ${cfg.dateModified}`,
  ];
  if (rule.triggers && rule.triggers.length > 0) {
    lines.push(`Triggers: ${rule.triggers.map((t) => `${t.label} (threshold: ${t.alertThreshold})`).join(", ")}`);
  } else {
    lines.push("Triggers: none");
  }
  return lines.join("\n");
}

// ─── Handler ─────────────────────────────────────────────────────

export const alertNoiseAuditHandler = async (
  rawParams: AlertNoiseAuditParams,
  ctx: ToolContext<SentryClient>,
): Promise<ToolResult & { pagination?: unknown }> => {
  const p = rawParams as Record<string, unknown> | null | undefined;
  validateRequiredString(p, "organization_slug");
  const params = rawParams as unknown as AlertNoiseAuditParams;

  // ── Step 1: Fetch c1 + c2 in parallel ──────────────────────────
  const [r1, r2] = await Promise.allSettled([
    fetchAlertRules(ctx, { organization_slug: params.organization_slug, project_ids: params.project_ids ?? [] }),
    fetchIncidents(ctx, { organization_slug: params.organization_slug, lookback_days: params.lookback_days }),
  ]);

  if (r1.status === "rejected") {
    throw r1.reason as Error;
  }

  const alertRules: AlertRuleItem[] = r1.value;
  const allIncidents: IncidentItem[] = r2.status === "fulfilled" ? r2.value : [];

  if (!alertRules || alertRules.length === 0) {
    throw noDataError("AlertRule", `organization ${params.organization_slug}`);
  }

  // ── Step 2: Transform ───────────────────────────────────────────
  // t2: filter out incidents with null alertRule
  const validIncidents = allIncidents.filter((i) => i.alertRule !== null);

  // t3: client-side window filter
  const cutoff = Date.now() - params.lookback_days * 86400000;
  const windowedIncidents = validIncidents.filter(
    (i) => new Date(i.dateStarted).getTime() >= cutoff,
  );

  // t4: group by alertRule.id
  const incidentMap = computeIncidentMap(windowedIncidents);

  // t5: enrich rules with incident counts
  const totalIncidents = windowedIncidents.length;
  const enrichedRules: EnrichedRule[] = alertRules.map((rule) => {
    const incidentCount = incidentMap.get(rule.id) ?? 0;
    const incidentPct = totalIncidents > 0
      ? ((incidentCount / totalIncidents) * 100).toFixed(1)
      : "0.0";
    return { ...rule, incidentCount, incidentPct };
  });

  // t6: sort by incidentCount DESC, name ASC
  const sortedRules = [...enrichedRules].sort(
    (a, b) => b.incidentCount - a.incidentCount || a.name.localeCompare(b.name),
  );

  // t7: top N + silent
  const topN = params.top_n ?? 10;
  const noisyRules = sortedRules.slice(0, topN);
  const silentRules = sortedRules.filter((r) => r.incidentCount === 0);
  const topRuleId = sortedRules[0]?.id ?? null;

  // ── Step 3: Fetch enrichment (c3 + c4) ─────────────────────────
  let topRuleDetail: EnrichedRule | null = noisyRules[0] ?? null;
  if (topRuleId && topRuleDetail) {
    const [r3, r4] = await Promise.allSettled([
      fetchTopRuleDetail(ctx, { organization_slug: params.organization_slug, alert_rule_id: topRuleId }),
      fetchTriggers(ctx, { organization_slug: params.organization_slug, alert_rule_id: topRuleId }),
    ]);
    const fullConfig = r3.status === "fulfilled" ? r3.value : null;
    const triggers = r4.status === "fulfilled" ? r4.value : [];
    topRuleDetail = { ...topRuleDetail, fullConfig: fullConfig ?? undefined, triggers };
    if (noisyRules.length > 0) {
      noisyRules[0] = topRuleDetail;
    }
  }

  // t9: summary
  const summary = buildSummary(alertRules, windowedIncidents, sortedRules, params);

  // ── Step 4: Format output ───────────────────────────────────────
  const budget = getTokenBudget("concise", ctx.env);
  const maxResults = getMaxResults("concise");
  const shownRules = noisyRules.slice(0, maxResults);

  const contextLine = `Alert noise audit for ${summary.organizationSlug}: ${summary.totalRules} rules · ${summary.totalIncidents} incidents · ${summary.analysisWindowDays}-day window`;

  const summarySection = `## Noise Summary\n${formatSummaryKV(summary)}`;

  const tableHeaders = ["Rank", "Rule Name", "Incidents", "% of Total", "Aggregate", "Time Window (min)", "Projects", "Status"];
  const rows: Record<string, string>[] = shownRules.map((rule, i) => ({
    "Rank": String(i + 1),
    "Rule Name": rule.name,
    "Incidents": String(rule.incidentCount),
    "% of Total": `${rule.incidentPct}%`,
    "Aggregate": rule.aggregate,
    "Time Window (min)": String(rule.timeWindow),
    "Projects": rule.projects.join(", "),
    "Status": String(rule.status),
  }));
  const tableSection = `## Top Noisy Alert Rules\n${formatCSV(tableHeaders, rows)}`;

  const topRuleSection = topRuleDetail?.fullConfig
    ? `\n${formatTopRuleConfigKV(topRuleDetail)}`
    : "";

  const silentSection = silentRules.length > 0
    ? `\n## Silent Rules (Zero Incidents in Window)\n${silentRules.map((r) => `- ${r.name} (ID: ${r.id})`).join("\n")}`
    : "";

  const content = `${contextLine}\n\n${summarySection}\n\n${tableSection}${topRuleSection}${silentSection}`;

  const { content: trimmed, pagination } = enforceTokenBudget(
    content, budget, sortedRules.length, shownRules.length, 0,
  );

  // ── Step 5: Hints ───────────────────────────────────────────────
  const hints: string[] = [
    "AlertRule.timeWindow is measured in minutes (e.g., 60 = 1-hour evaluation window, 1440 = 1-day window)",
    "Incident.alertRule is an embedded object in the API response; the client-side join uses incident.alertRule.id to match against alert rule IDs",
    "Incident status integers from the Sentry API: 20=OPEN, 10=WARNING, 0=CLOSED — only open/warning incidents contribute to active noise",
    "AlertRule.aggregate field contains the metric expression being evaluated (e.g., 'count()', 'p95(transaction.duration)')",
  ];

  if (noisyRules.length > 0 && (noisyRules[0]?.incidentCount ?? 0) > totalIncidents * 0.5) {
    hints.push(
      `Top rule '${noisyRules[0]?.name ?? ""}' accounts for over 50% of all incidents in the window — strong candidate for threshold adjustment, muting, or suppression`,
    );
  }
  if (summary.silentRulesCount > summary.totalRules * 0.3) {
    hints.push(
      `${summary.silentRulesCount} of ${summary.totalRules} rules fired zero incidents in the ${params.lookback_days}-day window — consider reviewing these for staleness, misconfiguration, or decommission`,
    );
  }
  if (totalIncidents === 0) {
    hints.push(
      `No incidents found in the ${params.lookback_days}-day window — verify the organization slug is correct or extend the lookback window`,
    );
  }
  if (topRuleDetail !== null && topRuleDetail.triggers !== undefined && topRuleDetail.triggers.length === 0) {
    hints.push(
      "Top noisy rule has no configured trigger actions — incidents are firing but no notifications are being sent",
    );
  }
  if (r2.status === "rejected") {
    hints.push("Partial data: Incident API unavailable — incident counts may be incomplete");
  }

  return { content: trimmed, hints, pagination };
};

void AlertNoiseAuditInput;
