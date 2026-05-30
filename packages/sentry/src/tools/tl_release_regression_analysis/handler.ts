import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { SentryClient } from "../../adapter/client.js";
import { ReleaseRegressionAnalysisInput } from "./schema.js";
import type {
  ReleaseRegressionAnalysisParams,
  ReleaseResponse,
  IssueItem,
  RegressionDelta,
} from "./types.js";
import {
  formatCSV,
  enforceTokenBudget,
  getTokenBudget,
  getMaxResults,
} from "../../adapter/sentry-output.js";
import { noDataError, validateRequiredString } from "../../adapter/sentry-errors.js";

// ─── Priority order ──────────────────────────────────────────────

const PRIORITY_ORDER: Record<string, number> = {
  critical: 0,
  high: 1,
  medium: 2,
  low: 3,
};

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchRelease(
  ctx: ToolContext<SentryClient>,
  params: { organization_slug: string; version: string },
): Promise<ReleaseResponse> {
  const encodedVersion = encodeURIComponent(params.version);
  return ctx.provider.get<ReleaseResponse>(
    `/organizations/${params.organization_slug}/releases/${encodedVersion}/`,
    {},
  );
}

async function fetchNewIssues(
  ctx: ToolContext<SentryClient>,
  params: ReleaseRegressionAnalysisParams,
): Promise<IssueItem[]> {
  const queryParams: Record<string, string> = {
    query: `firstRelease:${params.version}`,
    limit: String(params.limit ?? 25),
  };
  if (params.project) queryParams["project"] = params.project;
  if (params.environment) queryParams["environment"] = params.environment;
  return ctx.provider.get<IssueItem[]>(
    `/organizations/${params.organization_slug}/issues/`,
    queryParams,
  );
}

async function fetchResolvedIssues(
  ctx: ToolContext<SentryClient>,
  params: { organization_slug: string; version: string },
): Promise<IssueItem[]> {
  const encodedVersion = encodeURIComponent(params.version);
  return ctx.provider.get<IssueItem[]>(
    `/organizations/${params.organization_slug}/releases/${encodedVersion}/resolved/`,
    {},
  );
}

// ─── Compute helpers ─────────────────────────────────────────────

function computeRegressionDelta(
  newIssues: IssueItem[],
  resolvedIssues: IssueItem[],
  resolvedUnavailable: boolean,
): RegressionDelta {
  const newCount = newIssues.length;
  const resolvedCount = resolvedIssues.length;
  const netDelta = newCount - resolvedCount;
  let verdict: "GO" | "NEUTRAL" | "NO_GO";
  let verdictReason: string;
  if (netDelta > 0) {
    verdict = "NO_GO";
    verdictReason = `${netDelta} net new issue(s) introduced`;
  } else if (netDelta === 0) {
    verdict = "NEUTRAL";
    verdictReason = "No net change in issue count";
  } else {
    verdict = "GO";
    verdictReason = `Net improvement: ${Math.abs(netDelta)} more issue(s) resolved than introduced`;
  }
  return { newCount, resolvedCount, netDelta, verdict, verdictReason, resolvedUnavailable };
}

function sortNewIssues(issues: IssueItem[]): IssueItem[] {
  return [...issues].sort((a, b) => {
    const pa = PRIORITY_ORDER[a.priority] ?? 99;
    const pb = PRIORITY_ORDER[b.priority] ?? 99;
    if (pa !== pb) return pa - pb;
    return parseInt(b.count, 10) - parseInt(a.count, 10);
  });
}

// ─── Derive helpers ──────────────────────────────────────────────

function deriveAssignedTo(assignedTo: { name: string } | null | undefined): string {
  if (!assignedTo) return "—";
  return assignedTo.name;
}

// ─── Format helpers ──────────────────────────────────────────────

function formatSummarySection(release: ReleaseResponse, delta: RegressionDelta): string {
  const netDeltaStr = delta.netDelta > 0 ? `+${delta.netDelta}` : String(delta.netDelta);
  const commitStr = release.lastCommit
    ? `${release.lastCommit.id.slice(0, 7)} — ${release.lastCommit.message} (${release.lastCommit.author.name})`
    : "—";
  return [
    "## Release Regression Summary",
    `Version:       ${release.version}`,
    `Short Version: ${release.shortVersion}`,
    `Created:       ${release.dateCreated}`,
    `Released:      ${release.dateReleased ?? "—"}`,
    `New Issues:    ${delta.newCount}`,
    `Resolved:      ${delta.resolvedCount}`,
    `Net Delta:     ${netDeltaStr}`,
    `Verdict:       ${delta.verdict}`,
    `Reason:        ${delta.verdictReason}`,
    `Last Commit:   ${commitStr}`,
  ].join("\n");
}

function formatNewIssuesTable(issues: IssueItem[]): string {
  const headers = ["Priority", "Title", "Project", "First Seen", "Event Count", "Assigned To"];
  if (issues.length === 0) return "## New Issues Introduced\n(no new issues)";
  const rows: Record<string, string>[] = issues.map((issue) => ({
    "Priority": issue.priority,
    "Title": issue.title,
    "Project": issue.project.slug,
    "First Seen": issue.firstSeen,
    "Event Count": issue.count,
    "Assigned To": deriveAssignedTo(issue.assignedTo),
  }));
  return `## New Issues Introduced\n${formatCSV(headers, rows)}`;
}

function formatResolvedTable(issues: IssueItem[]): string {
  const headers = ["Priority", "Title", "Project", "Last Seen", "Event Count"];
  if (issues.length === 0) return "## Issues Resolved by This Release\n(no resolved issues)";
  const rows: Record<string, string>[] = issues.map((issue) => ({
    "Priority": issue.priority,
    "Title": issue.title,
    "Project": issue.project.slug,
    "Last Seen": issue.lastSeen,
    "Event Count": issue.count,
  }));
  return `## Issues Resolved by This Release\n${formatCSV(headers, rows)}`;
}

// ─── Hints builder ────────────────────────────────────────────────

function buildHints(
  newIssues: IssueItem[],
  delta: RegressionDelta,
  degraded: string[],
  limit: number,
): string[] {
  const hints: string[] = [
    "Issue priority levels: critical > high > medium > low",
    "Net delta = new issues introduced minus issues resolved in this release. Negative delta means the release is a net improvement.",
    "Verdict is GO (net improvement or neutral), NEUTRAL (no change), or NO_GO (net regression). This is advisory only.",
    "Release version strings with special characters (e.g., '+', '@', '/') are URL-encoded automatically before API lookup.",
    "The resolved issues list shows issues marked as resolved in or before this release version — it may be empty if none were explicitly resolved.",
  ];
  if (delta.verdict === "NO_GO") {
    hints.push(
      `Regression detected: ${delta.newCount} new issue(s) introduced, ${delta.resolvedCount} resolved. Net delta: +${delta.netDelta}. Consider rollback or hotfix before wider rollout.`,
    );
  }
  if (delta.verdict === "GO") {
    hints.push(
      `Release health is improving: ${delta.resolvedCount} issue(s) resolved, ${delta.newCount} introduced. Net delta: ${delta.netDelta}.`,
    );
  }
  if (delta.resolvedUnavailable) {
    hints.push(
      "Resolved issues count could not be retrieved — net delta is computed from new issues only. Resolved count shown as 0.",
    );
  }
  if (newIssues.some((i) => i.isUnhandled === true)) {
    hints.push(
      "One or more new issues are unhandled exceptions — these represent crashes and should be prioritized immediately.",
    );
  }
  if (newIssues.some((i) => i.priority === "critical")) {
    hints.push("Critical-priority issues detected in this release. Immediate investigation recommended.");
  }
  if (newIssues.length === limit) {
    hints.push(
      `New issue list is capped at ${limit}. There may be additional issues. Increase the limit parameter or filter by project for a narrower view.`,
    );
  }
  if (degraded.length > 0) {
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable`);
  }
  return hints;
}

// ─── Handler ─────────────────────────────────────────────────────

export const releaseRegressionAnalysisHandler = async (
  rawParams: ReleaseRegressionAnalysisParams,
  ctx: ToolContext<SentryClient>,
): Promise<ToolResult & { pagination?: unknown }> => {
  const p = rawParams as Record<string, unknown> | null | undefined;
  validateRequiredString(p, "organization_slug");
  validateRequiredString(p, "version");
  const params = rawParams as unknown as ReleaseRegressionAnalysisParams;

  // Step 1: Fetch release (CRITICAL)
  const release = await fetchRelease(ctx, params).catch(() => {
    throw noDataError("Release", `version ${params.version} in org ${params.organization_slug}`);
  });

  // Step 2: Fetch new issues (CRITICAL) + resolved issues (ENRICHMENT) in parallel
  const [r2, r3] = await Promise.allSettled([
    fetchNewIssues(ctx, params),
    fetchResolvedIssues(ctx, params),
  ]);

  if (r2.status === "rejected") throw r2.reason as Error;
  const newIssues = r2.value;
  const resolvedUnavailable = r3.status === "rejected";
  const resolvedIssues = r3.status === "fulfilled" ? r3.value : [];
  const degraded: string[] = [];
  if (resolvedUnavailable) degraded.push("ResolvedIssues");

  // Step 3: Transform
  const regressionDelta = computeRegressionDelta(newIssues, resolvedIssues, resolvedUnavailable);
  const sortedNewIssues = sortNewIssues(newIssues);

  // Step 4: Format output
  const budget = getTokenBudget("detailed", ctx.env);
  const maxResults = getMaxResults("detailed");
  const total = sortedNewIssues.length;
  const shown = sortedNewIssues.slice(0, maxResults);
  const shownResolved = resolvedIssues.slice(0, maxResults);

  const contextLine = `Release ${release.version} | ${regressionDelta.newCount} new issue(s), ${regressionDelta.resolvedCount} resolved | Net delta: ${regressionDelta.netDelta} | Verdict: ${regressionDelta.verdict}`;
  const summarySection = formatSummarySection(release, regressionDelta);
  const newIssuesSection = formatNewIssuesTable(shown);
  const resolvedSection = formatResolvedTable(shownResolved);
  const content = [contextLine, summarySection, newIssuesSection, resolvedSection].join("\n\n");

  const { content: trimmed, pagination } = enforceTokenBudget(
    content,
    budget,
    total,
    shown.length,
    0,
  );

  // Step 5: Hints
  const hints = buildHints(newIssues, regressionDelta, degraded, params.limit ?? 25);

  return { content: trimmed, hints, pagination };
};

void ReleaseRegressionAnalysisInput;
