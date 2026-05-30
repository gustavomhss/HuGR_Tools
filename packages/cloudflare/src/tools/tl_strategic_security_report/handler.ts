import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { CloudflareClient } from "../../adapter/client";
import type { StrategicSecurityReportParams } from "./types.js";
import type {
  InsightItem,
  InsightsResponse,
  SeverityResponse,
  EventsResponse,
  RfisResponse,
  SeverityCount,
  EventItem,
  RfiItem,
  SeveritySummary,
  EventLandscape,
  CorrelatedIssue,
  RfiPortfolioAnalysis,
  StrategicRecommendation,
} from "./types.js";
import { formatCSV } from "../../adapter/cloudflare-output.js";
import { enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/cloudflare-output.js";
import { noDataError } from "../../adapter/cloudflare-errors.js";

// ─── Constants ───────────────────────────────────────────────────

const SEVERITY_RANK: Record<string, number> = { critical: 3, high: 2, medium: 1, low: 0 };

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchInsights(
  ctx: ToolContext<CloudflareClient>,
  params: StrategicSecurityReportParams,
): Promise<InsightsResponse> {
  const queryParams: Record<string, string> = { page: "1" };
  if (params.max_issues) queryParams.per_page = String(params.max_issues);
  if (params.severity_filter) queryParams.severity = params.severity_filter;
  return (await ctx.provider.get<unknown>(
    `/accounts/${params.account_id}/security-center/insights`,
    queryParams,
  )) as unknown as InsightsResponse;
}

async function fetchSeverityCounts(
  ctx: ToolContext<CloudflareClient>,
  params: StrategicSecurityReportParams,
): Promise<SeverityResponse> {
  return (await ctx.provider.get<unknown>(
    `/accounts/${params.account_id}/security-center/insights/severity`,
  )) as unknown as SeverityResponse;
}

async function fetchEvents(
  ctx: ToolContext<CloudflareClient>,
  params: StrategicSecurityReportParams,
): Promise<EventsResponse> {
  return (await ctx.provider.get<unknown>(
    `/accounts/${params.account_id}/cloudforce-one/events`,
    { per_page: "100", page: "1" },
  )) as unknown as EventsResponse;
}

async function fetchRfis(
  ctx: ToolContext<CloudflareClient>,
  params: StrategicSecurityReportParams,
): Promise<RfisResponse> {
  const body: Record<string, unknown> = { per_page: 100, page: 1 };
  if (params.rfi_status_filter) body.status = params.rfi_status_filter;
  return (await ctx.provider.post<unknown>(
    `/accounts/${params.account_id}/cloudforce-one/requests`,
    body as unknown as Record<string, string>,
  )) as unknown as RfisResponse;
}

// ─── Transformation helpers ──────────────────────────────────────

function filterActiveInsights(insights: InsightItem[], severityFilter: string): InsightItem[] {
  const minRank = SEVERITY_RANK[severityFilter] ?? 0;
  return insights.filter(
    (item) => !item.dismissed && (SEVERITY_RANK[item.severity] ?? 0) >= minRank,
  );
}

function computeSeveritySummary(
  severityData: SeverityCount[],
  activeInsights: InsightItem[],
): SeveritySummary {
  let critical = 0, high = 0, medium = 0, low = 0;
  if (severityData.length > 0) {
    for (const s of severityData) {
      if (s.severity === "critical") critical = s.count;
      else if (s.severity === "high") high = s.count;
      else if (s.severity === "medium") medium = s.count;
      else if (s.severity === "low") low = s.count;
    }
  } else {
    for (const issue of activeInsights) {
      if (issue.severity === "critical") critical++;
      else if (issue.severity === "high") high++;
      else if (issue.severity === "medium") medium++;
      else if (issue.severity === "low") low++;
    }
  }
  return {
    critical, high, medium, low,
    total: critical + high + medium + low,
    active_count: activeInsights.length,
  };
}

function filterRecentEvents(
  events: EventItem[],
  daysBack: number,
  industrySector?: string,
): EventItem[] {
  const cutoff = new Date(Date.now() - daysBack * 86400000);
  return events.filter((event) => {
    if (new Date(event.created) < cutoff) return false;
    if (industrySector) {
      const sectorLower = industrySector.toLowerCase();
      return event.target_industries.some((ind) => ind.toLowerCase().includes(sectorLower));
    }
    return true;
  });
}

function computeEventLandscape(events: EventItem[]): EventLandscape {
  if (events.length === 0) {
    return { total_events: 0, categoryDistribution: [], active_industries: [] };
  }
  const catMap = events.reduce<Record<string, number>>((acc, e) => {
    acc[e.category] = (acc[e.category] ?? 0) + 1;
    return acc;
  }, {});
  const categoryDistribution = Object.entries(catMap)
    .map(([category, count]) => ({ category, count }))
    .sort((a, b) => b.count - a.count);
  const industrySet = new Set<string>();
  for (const e of events) {
    for (const ind of e.target_industries) industrySet.add(ind);
  }
  return {
    total_events: events.length,
    categoryDistribution,
    active_industries: Array.from(industrySet).sort(),
  };
}

function computeCorrelatedIssues(
  activeInsights: InsightItem[],
  landscape: EventLandscape,
): CorrelatedIssue[] {
  const categories = landscape.categoryDistribution;
  const correlated = activeInsights.map((issue) => {
    let score = 0;
    const matchedCategories = new Set<string>();

    const classLower = issue.issue_class.toLowerCase();
    for (const cat of categories) {
      if (cat.category.toLowerCase().includes(classLower)) {
        score += 1;
        matchedCategories.add(cat.category);
        break;
      }
    }

    const typeLower = issue.issue_type.toLowerCase();
    for (const cat of categories) {
      if (cat.category.toLowerCase().includes(typeLower)) {
        score += 1;
        matchedCategories.add(cat.category);
        break;
      }
    }

    if (issue.severity === "critical") score += 1;

    return {
      ...issue,
      threat_alignment_score: score,
      matched_event_categories: Array.from(matchedCategories),
    };
  });

  return correlated.sort((a, b) => {
    const scoreDiff = b.threat_alignment_score - a.threat_alignment_score;
    if (scoreDiff !== 0) return scoreDiff;
    return (SEVERITY_RANK[b.severity] ?? 0) - (SEVERITY_RANK[a.severity] ?? 0);
  });
}

function computeRfiPortfolioAnalysis(
  rfis: RfiItem[],
  landscape: EventLandscape,
): RfiPortfolioAnalysis {
  const statusBreakdown = rfis.reduce<Record<string, number>>((acc, rfi) => {
    acc[rfi.status] = (acc[rfi.status] ?? 0) + 1;
    return acc;
  }, {});

  const priorityMap = rfis.reduce<Record<string, { open: number; completed: number }>>(
    (acc, rfi) => {
      if (!acc[rfi.priority]) acc[rfi.priority] = { open: 0, completed: 0 };
      if (rfi.status === "completed") acc[rfi.priority]!.completed++;
      else if (rfi.status !== "declined") acc[rfi.priority]!.open++;
      return acc;
    },
    {},
  );
  const priority_breakdown = Object.entries(priorityMap).map(([priority, counts]) => ({
    priority,
    open: counts.open,
    completed: counts.completed,
  }));

  const covered_categories: string[] = [];
  const uncovered_categories: string[] = [];
  for (const cat of landscape.categoryDistribution) {
    const catLower = cat.category.toLowerCase();
    const isCovered = rfis.some((rfi) =>
      `${rfi.summary} ${rfi.request}`.toLowerCase().includes(catLower),
    );
    if (isCovered) covered_categories.push(cat.category);
    else uncovered_categories.push(cat.category);
  }

  const total_categories = landscape.categoryDistribution.length;
  const pir_coverage_score =
    total_categories > 0
      ? Math.round((covered_categories.length / total_categories) * 100)
      : 0;

  return { statusBreakdown, priority_breakdown, pir_coverage_score, covered_categories, uncovered_categories };
}

function mapSeverityToPriority(severity: string): "critical" | "high" | "medium" {
  if (severity === "critical") return "critical";
  if (severity === "high") return "high";
  return "medium";
}

function computeStrategicRecommendations(
  correlatedIssues: CorrelatedIssue[],
  rfiPortfolio: RfiPortfolioAnalysis | null,
): StrategicRecommendation[] {
  const PRIORITY_RANK: Record<string, number> = { critical: 3, high: 2, medium: 1 };
  const entries: StrategicRecommendation[] = [];

  for (const issue of correlatedIssues) {
    if (issue.threat_alignment_score >= 2) {
      entries.push({
        rank: 0,
        recommendation: `Remediate ${issue.subject}: ${issue.remediation}`,
        rationale: `Actively aligned with threat campaigns: ${issue.matched_event_categories.join(", ")}`,
        priority: mapSeverityToPriority(issue.severity),
        alignment_score: issue.threat_alignment_score,
      });
    }
  }

  if (rfiPortfolio && rfiPortfolio.uncovered_categories.length > 0) {
    entries.push({
      rank: 0,
      recommendation: `Create new PIR covering: ${rfiPortfolio.uncovered_categories.slice(0, 3).join(", ")}`,
      rationale: `Coverage gap: ${rfiPortfolio.pir_coverage_score}% of active threat categories have corresponding PIRs`,
      priority: "high",
      alignment_score: 0,
    });
  }

  entries.sort((a, b) => {
    const priorityDiff = (PRIORITY_RANK[b.priority] ?? 0) - (PRIORITY_RANK[a.priority] ?? 0);
    if (priorityDiff !== 0) return priorityDiff;
    return b.alignment_score - a.alignment_score;
  });

  return entries.slice(0, 5).map((entry, i) => ({ ...entry, rank: i + 1 }));
}

// ─── Format helpers ───────────────────────────────────────────────

function formatAttackSurfaceSummary(summary: SeveritySummary): string {
  return [
    "## Attack Surface Summary",
    `Critical: ${summary.critical}`,
    `High: ${summary.high}`,
    `Medium: ${summary.medium}`,
    `Low: ${summary.low}`,
    `Total Issues: ${summary.total}`,
    `Active (filtered): ${summary.active_count}`,
  ].join("\n");
}

function formatIssuesTable(issues: CorrelatedIssue[]): string {
  const header = "## Top Issues by Threat Alignment";
  if (issues.length === 0) return `${header}\nNo issues match the current severity filter.`;
  const headers = ["Issue", "Severity", "Class", "Alignment Score", "Matched Campaign Categories", "Remediation"];
  const rows: Record<string, string>[] = issues.map((issue) => ({
    "Issue": issue.subject,
    "Severity": issue.severity,
    "Class": issue.issue_class,
    "Alignment Score": String(issue.threat_alignment_score),
    "Matched Campaign Categories": issue.matched_event_categories.join(", "),
    "Remediation": issue.remediation,
  }));
  const csv = formatCSV(headers, rows);
  return `${header}\n${csv}`;
}

function formatLandscapeTable(landscape: EventLandscape): string {
  const header = "## Active Threat Landscape";
  if (landscape.total_events === 0) {
    return `${header}\nTotal events: 0\nNo threat events found for the selected time window.`;
  }
  const total = landscape.total_events;
  const headers = ["Event Category", "Count", "% of Total"];
  const rows: Record<string, string>[] = landscape.categoryDistribution.map((entry) => ({
    "Event Category": entry.category,
    "Count": String(entry.count),
    "% of Total": `${Math.round((entry.count / total) * 100)}%`,
  }));
  const csv = formatCSV(headers, rows);
  return `${header}\nTotal events: ${total}\n${csv}`;
}

function formatPortfolioTable(portfolio: RfiPortfolioAnalysis): string {
  const header = "## Intelligence Portfolio Status";
  const statusEntries = Object.entries(portfolio.statusBreakdown);
  if (statusEntries.length === 0) return `${header}\nNo RFI/PIR data available.`;
  const headers = ["Status", "Count", "Priority", "PIR Coverage Score", "Uncovered Categories"];
  const rows: Record<string, string>[] = statusEntries.map(([status, count], index) => ({
    "Status": status,
    "Count": String(count),
    "Priority": index === 0
      ? portfolio.priority_breakdown.map((p) => `${p.priority}(o:${p.open}/c:${p.completed})`).join(", ")
      : "",
    "PIR Coverage Score": index === 0 ? `${portfolio.pir_coverage_score}%` : "",
    "Uncovered Categories": index === 0 ? portfolio.uncovered_categories.join(", ") : "",
  }));
  const csv = formatCSV(headers, rows);
  return `${header}\nCovered: ${portfolio.covered_categories.join(", ")}\n${csv}`;
}

function formatRecommendationsList(recommendations: StrategicRecommendation[]): string {
  const header = "## Strategic Recommendations";
  if (recommendations.length === 0) {
    return `${header}\nNo high-priority recommendations at this time.`;
  }
  const lines = recommendations.map(
    (r) => `${r.rank}. [${r.priority.toUpperCase()}] ${r.recommendation}\n   Rationale: ${r.rationale}`,
  );
  return `${header}\n${lines.join("\n\n")}`;
}

function buildHints(
  summary: SeveritySummary,
  correlated: CorrelatedIssue[],
  landscape: EventLandscape,
  rfiPortfolio: RfiPortfolioAnalysis | null,
  params: StrategicSecurityReportParams,
  c4Failed: boolean,
  c4Skipped: boolean,
): string[] {
  const hints: string[] = [
    "Attack surface insight severity values: 'critical', 'high', 'medium', 'low'",
    "Threat alignment score 0-3: 0=no campaign overlap, 1=partial keyword match, 2=strong match, 3=critical severity + strong match",
    "RFI/PIR status values: 'open', 'accepted', 'inProgress', 'completed', 'declined'",
    "Cloudforce One events are scoped to your account's intelligence subscription access level — contact Cloudflare if event data is absent",
    "Zone-level attack surface data is excluded from this report — only account-level security center insights are available (zone scoping not supported in this tool)",
  ];

  if (summary.critical > 0) {
    hints.push(`${summary.critical} critical-severity issues detected — immediate remediation required before addressing lower-priority items`);
  }

  const alignedCount = correlated.filter((i) => i.threat_alignment_score >= 2).length;
  if (alignedCount > 0) {
    hints.push(`${alignedCount} issues are actively aligned with observed threat campaigns — these should anchor the CISO briefing`);
  }

  if (
    params.report_mode === "intel_portfolio" &&
    rfiPortfolio !== null &&
    rfiPortfolio.pir_coverage_score < 50
  ) {
    hints.push(`PIR coverage is below 50% (${rfiPortfolio.pir_coverage_score}%) relative to active threat categories — consider expanding intelligence requirements to close gaps`);
  }

  if (landscape.total_events === 0) {
    hints.push("No Cloudforce One events found for the selected time range and industry filter — threat landscape correlation is unavailable; verify CF1 subscription access and adjust days_back or industry_sector");
  }

  if (c4Skipped || c4Failed) {
    hints.push("RFI/PIR portfolio data could not be retrieved — Intelligence Portfolio Status section is omitted; verify account has Cloudforce One RFI access");
  }

  return hints;
}

// ─── Handler ─────────────────────────────────────────────────────

export const strategicSecurityReportHandler = async (
  rawParams: StrategicSecurityReportParams,
  ctx: ToolContext<CloudflareClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as StrategicSecurityReportParams;

  // ── Step 1: Fetch all APIs in parallel ──────────────────────────
  const [r1, r2, r3, r4] = await Promise.allSettled([
    fetchInsights(ctx, params),
    fetchSeverityCounts(ctx, params),
    fetchEvents(ctx, params),
    fetchRfis(ctx, params),
  ]);

  // c1 is CRITICAL — no data means we cannot produce the report
  if (r1.status === "rejected") throw noDataError("SecurityInsight", "security center insights");
  const rawInsightsValue = r1.value.result;
  const rawInsights = Array.isArray(rawInsightsValue) ? rawInsightsValue : [];
  if (rawInsights.length === 0) throw noDataError("SecurityInsight", "security center insights");

  const degraded: string[] = [];
  const severityData = r2.status === "fulfilled" ? (r2.value.result ?? []) : [];
  if (r2.status === "rejected") degraded.push("SeverityCounts");

  const rawEvents = r3.status === "fulfilled" ? (r3.value.result ?? []) : [];
  if (r3.status === "rejected") degraded.push("Events");

  const c4Failed = r4.status === "rejected";
  const rawRfis = r4.status === "fulfilled" ? (r4.value.result ?? []) : [];

  // ── Step 2: Transform ───────────────────────────────────────────
  const severityFilter = params.severity_filter ?? "high";
  const daysBack = params.days_back ?? 30;

  const activeInsights = filterActiveInsights(rawInsights, severityFilter);
  const severitySummary = computeSeveritySummary(severityData, activeInsights);
  const recentEvents = filterRecentEvents(rawEvents, daysBack, params.industry_sector);
  const eventLandscape = computeEventLandscape(recentEvents);
  const correlatedIssues = computeCorrelatedIssues(activeInsights, eventLandscape);

  const rfiPortfolio =
    params.report_mode === "intel_portfolio" && !c4Failed && rawRfis.length > 0
      ? computeRfiPortfolioAnalysis(rawRfis, eventLandscape)
      : null;

  const recommendations = computeStrategicRecommendations(correlatedIssues, rfiPortfolio);

  // ── Step 3: Format output ───────────────────────────────────────
  const budget = getTokenBudget("concise", ctx.env);
  const maxIssues = getMaxResults("concise");
  const shownIssues = correlatedIssues.slice(0, maxIssues);

  const sections: string[] = [
    formatAttackSurfaceSummary(severitySummary),
    formatIssuesTable(shownIssues),
    formatLandscapeTable(eventLandscape),
  ];
  if (rfiPortfolio) sections.push(formatPortfolioTable(rfiPortfolio));
  sections.push(formatRecommendationsList(recommendations));

  const contextLine = `Strategic security report for account ${params.account_id} | Mode: ${params.report_mode} | ${severitySummary.active_count} active issues | ${eventLandscape.total_events} threat events (${daysBack}d window)`;
  const content = `${contextLine}\n\n${sections.join("\n\n")}`;

  const { content: trimmed, pagination } = enforceTokenBudget(
    content, budget, correlatedIssues.length, shownIssues.length, 0);

  // ── Step 4: Hints ───────────────────────────────────────────────
  const hints = buildHints(
    severitySummary,
    correlatedIssues,
    eventLandscape,
    rfiPortfolio,
    params,
    c4Failed,
    false,
  );

  if (degraded.length > 0) {
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable`);
  }

  return { content: trimmed, hints, pagination };
};
