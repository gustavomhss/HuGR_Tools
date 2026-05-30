import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { SentryClient } from "../../adapter/client.js";
import { ExternalLinkGovernanceInput } from "./schema.js";
import type {
  ExternalLinkGovernanceParams,
  IssueItem,
  AppInstallation,
  ExternalIssueItem,
  EnrichedIssue,
  AppStat,
  GovernanceStats,
} from "./types.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/sentry-output.js";
import { noDataError, validateRequiredString } from "../../adapter/sentry-errors.js";

// ─── Priority order ───────────────────────────────────────────────

const PRIORITY_ORDER: Record<string, number> = {
  critical: 0,
  high: 1,
  medium: 2,
  low: 3,
};

// ─── Fetch helpers ────────────────────────────────────────────────

async function fetchIssues(
  ctx: ToolContext<SentryClient>,
  params: ExternalLinkGovernanceParams,
): Promise<IssueItem[]> {
  const queryParams: Record<string, string> = {
    query: params.query ?? "is:unresolved",
    limit: String(params.limit ?? 25),
  };
  if (params.project) queryParams["project"] = params.project;
  return ctx.provider.get<IssueItem[]>(
    `/organizations/${params.organization_slug}/issues/`,
    queryParams,
  );
}

async function fetchSentryAppInstallations(
  ctx: ToolContext<SentryClient>,
  params: ExternalLinkGovernanceParams,
): Promise<AppInstallation[]> {
  return ctx.provider.get<AppInstallation[]>(
    `/organizations/${params.organization_slug}/sentry-app-installations/`,
  );
}

async function fetchExternalIssues(
  ctx: ToolContext<SentryClient>,
  params: ExternalLinkGovernanceParams,
  issueId: string,
): Promise<ExternalIssueItem[]> {
  return ctx.provider.get<ExternalIssueItem[]>(
    `/organizations/${params.organization_slug}/issues/${issueId}/external-issues/`,
  );
}

// ─── Compute helpers ──────────────────────────────────────────────

function computeGovernanceStats(
  enrichedIssues: EnrichedIssue[],
  appInstallations: AppInstallation[],
): GovernanceStats {
  const totalIssues = enrichedIssues.length;
  const linkedCount = enrichedIssues.filter((i) => i.externalLinks.length > 0).length;
  const unlinkedCount = totalIssues - linkedCount;
  const linkageCoverage =
    totalIssues > 0 ? Math.round((linkedCount / totalIssues) * 100) : 0;

  const perAppStats: AppStat[] = appInstallations.map((install) => ({
    appName: install.app.name,
    appSlug: install.app.slug,
    installationStatus: install.status,
    scopes: install.app.scopes,
    issuesLinkedViaApp: enrichedIssues.filter((issue) =>
      issue.externalLinks.some(
        (ext) => ext.serviceType.toLowerCase() === install.app.slug.toLowerCase(),
      ),
    ).length,
  }));

  return { totalIssues, linkedCount, unlinkedCount, linkageCoverage, perAppStats };
}

function sortByPriority(issues: EnrichedIssue[]): EnrichedIssue[] {
  return [...issues].sort((a, b) => {
    const pa = PRIORITY_ORDER[a.priority?.toLowerCase() ?? ""] ?? 4;
    const pb = PRIORITY_ORDER[b.priority?.toLowerCase() ?? ""] ?? 4;
    if (pa !== pb) return pa - pb;
    return new Date(b.lastSeen).getTime() - new Date(a.lastSeen).getTime();
  });
}

// ─── Format helpers ───────────────────────────────────────────────

function buildCoverageSummary(stats: GovernanceStats): string {
  return [
    `Total Issues: ${stats.totalIssues}`,
    `Linked: ${stats.linkedCount}`,
    `Unlinked: ${stats.unlinkedCount}`,
    `Coverage: ${stats.linkageCoverage}%`,
  ].join("\n");
}

function buildIntegrationsTable(perAppStats: AppStat[]): string {
  if (perAppStats.length === 0) return "No integrations installed.";
  const headers = ["App Name", "Status", "Scopes", "Issues Linked"];
  const rows: Record<string, string>[] = perAppStats.map((app) => ({
    "App Name": app.appName,
    "Status": app.installationStatus,
    "Scopes": app.scopes.join(", "),
    "Issues Linked": String(app.issuesLinkedViaApp),
  }));
  return formatCSV(headers, rows);
}

function buildUnlinkedTable(issues: EnrichedIssue[]): string {
  if (issues.length === 0) return "No unlinked issues found.";
  const headers = ["Issue ID", "Title", "Priority", "Last Seen", "Event Count"];
  const rows: Record<string, string>[] = issues.map((issue) => ({
    "Issue ID": issue.id,
    "Title": issue.title,
    "Priority": issue.priority ?? "unknown",
    "Last Seen": issue.lastSeen,
    "Event Count": issue.count,
  }));
  return formatCSV(headers, rows);
}

function buildLinkedTable(issues: EnrichedIssue[]): string {
  if (issues.length === 0) return "No linked issues found.";
  const headers = ["Issue ID", "Title", "External Ticket", "Tracker", "External URL"];
  const rows: Record<string, string>[] = [];
  for (const issue of issues) {
    for (const ext of issue.externalLinks) {
      rows.push({
        "Issue ID": issue.id,
        "Title": issue.title,
        "External Ticket": ext.displayName,
        "Tracker": ext.serviceType,
        "External URL": ext.webUrl,
      });
    }
  }
  return formatCSV(headers, rows);
}

// ─── Handler ──────────────────────────────────────────────────────

export const externalLinkGovernanceHandler = async (
  rawParams: ExternalLinkGovernanceParams,
  ctx: ToolContext<SentryClient>,
): Promise<ToolResult & { pagination?: unknown }> => {
  const p = rawParams as Record<string, unknown> | null | undefined;
  validateRequiredString(p, "organization_slug");
  const params = rawParams as unknown as ExternalLinkGovernanceParams;

  // Step 1: Parallel fetch c1 + c2
  const [r1, r2] = await Promise.allSettled([
    fetchIssues(ctx, params),
    fetchSentryAppInstallations(ctx, params),
  ]);

  if (r1.status === "rejected") throw r1.reason as Error;
  if (r2.status === "rejected") throw r2.reason as Error;

  const issues = r1.value;
  const appInstallations = r2.value;

  // Empty issues: no ExternalIssues to audit
  if (issues.length === 0) {
    throw noDataError(
      "ExternalIssue",
      `query "${params.query ?? "is:unresolved"}" in ${params.organization_slug}`,
    );
  }

  // Step 2: Fetch c3 per issue (ENRICHMENT — degrade gracefully on failure)
  const c3Results = await Promise.allSettled(
    issues.map((issue) => fetchExternalIssues(ctx, params, issue.id)),
  );

  const externalIssuesMap = new Map<string, ExternalIssueItem[]>();
  let hasPartialFailure = false;
  issues.forEach((issue, idx) => {
    const result = c3Results[idx];
    if (result?.status === "fulfilled") {
      externalIssuesMap.set(issue.id, result.value);
    } else {
      externalIssuesMap.set(issue.id, []);
      hasPartialFailure = true;
    }
  });

  // t3: Build enriched issues (JOIN)
  const enrichedIssues: EnrichedIssue[] = issues.map((issue) => ({
    ...issue,
    externalLinks: externalIssuesMap.get(issue.id) ?? [],
  }));

  // t4: Compute governance stats
  const stats = computeGovernanceStats(enrichedIssues, appInstallations);

  // t5: Sort — partition and sort by priority + lastSeen DESC
  const maxResults = getMaxResults("concise");
  const unlinked = sortByPriority(
    enrichedIssues.filter((i) => i.externalLinks.length === 0),
  ).slice(0, maxResults);
  const linked = sortByPriority(
    enrichedIssues.filter((i) => i.externalLinks.length > 0),
  );

  // Step 3: Format output
  const budget = getTokenBudget("concise", ctx.env);
  const contextLine =
    `Auditing ${stats.totalIssues} issues in ${params.organization_slug} — ` +
    `${stats.linkedCount} linked (${stats.linkageCoverage}%), ${stats.unlinkedCount} unlinked`;

  const sections = [
    `## Linkage Coverage Summary\n${buildCoverageSummary(stats)}`,
    `## Installed Integrations\n${buildIntegrationsTable(stats.perAppStats)}`,
    `## Unlinked Issues\n${buildUnlinkedTable(unlinked)}`,
    `## Linked Issues\n${buildLinkedTable(linked)}`,
  ];
  const content = `${contextLine}\n\n${sections.join("\n\n")}`;

  const { content: trimmed, pagination } = enforceTokenBudget(
    content,
    budget,
    stats.totalIssues,
    unlinked.length + linked.length,
    0,
  );

  // Step 4: Hints
  const hints: string[] = [
    "ExternalIssue links are created via installed SentryApp integrations (Jira, GitHub Issues, Linear, etc.)",
    "An issue can have multiple external links across different integrations simultaneously",
    "SentryApp installation status 'installed' means the app is active and can create new external links",
  ];

  if (stats.unlinkedCount > 0 && stats.unlinkedCount === stats.totalIssues) {
    hints.push(
      `None of the ${stats.totalIssues} audited issues have external tracker links — consider creating tickets in your issue tracker for high-priority items`,
    );
  }
  if (appInstallations.length === 0) {
    hints.push(
      "No SentryApp integrations are installed on this organization — external linking requires a Jira, GitHub, or custom SentryApp integration to be configured first",
    );
  }
  if (stats.linkageCoverage === 100) {
    hints.push(
      `All ${stats.totalIssues} audited issues have at least one external tracker link — linkage governance is complete`,
    );
  }
  if (stats.unlinkedCount > 0 && appInstallations.length > 0) {
    hints.push(
      `${stats.unlinkedCount} issue(s) are unlinked despite ${appInstallations.length} integration(s) being installed — review unlinked issues and create external tickets as needed`,
    );
  }
  if (hasPartialFailure) {
    hints.push(
      "External link data for some issues may be incomplete due to partial API failures — counts are conservative",
    );
  }

  return { content: trimmed, hints, pagination };
};

void ExternalLinkGovernanceInput;
