import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { SentryClient } from "../../adapter/client.js";
import { DeployRegressionReportInput } from "./schema.js";
import { validateRequiredString } from "../../adapter/sentry-errors.js";
import type {
  DeployRegressionReportParams,
  ReleaseResponse,
  DeployRecord,
  IssueRecord,
  TopIssueDetail,
  DeploySummary,
  DeployWindow,
  RegressionIssue,
} from "./types.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/sentry-output.js";
import { noDataError } from "../../adapter/sentry-errors.js";
import { injectVerdict, renderVerdict, withSkill } from "@hugr-datadog/shared/incident/protocol";
import { buildDeployVerdict } from "./verdict.js";
import { buildSkill } from "./skill.js";

// ─── Fetch helpers ────────────────────────────────────────────────

async function fetchRelease(
  ctx: ToolContext<SentryClient>,
  params: DeployRegressionReportParams,
): Promise<ReleaseResponse> {
  const v = encodeURIComponent(params.version);
  return ctx.provider.get<ReleaseResponse>(
    `/organizations/${params.organization_slug}/releases/${v}/`,
    {},
  );
}

async function fetchDeploys(
  ctx: ToolContext<SentryClient>,
  params: DeployRegressionReportParams,
): Promise<DeployRecord[]> {
  const v = encodeURIComponent(params.version);
  return ctx.provider.get<DeployRecord[]>(
    `/organizations/${params.organization_slug}/releases/${v}/deploys/`,
    {},
  );
}

async function fetchIssues(
  ctx: ToolContext<SentryClient>,
  params: DeployRegressionReportParams,
): Promise<IssueRecord[]> {
  const queryParams: Record<string, string> = {
    query: `firstRelease:${params.version} is:unresolved`,
    limit: String(params.issue_limit ?? 20),
  };
  if (params.project_slug) queryParams["project"] = params.project_slug;
  return ctx.provider.get<IssueRecord[]>(
    `/organizations/${params.organization_slug}/issues/`,
    queryParams,
  );
}

async function fetchTopIssueDetail(
  ctx: ToolContext<SentryClient>,
  organizationSlug: string,
  issueId: string,
): Promise<TopIssueDetail | null> {
  try {
    return await ctx.provider.get<TopIssueDetail>(
      `/organizations/${organizationSlug}/issues/${issueId}/`,
      {},
    );
  } catch (_err) {
    return null;
  }
}

// ─── Derive / Compute helpers ─────────────────────────────────────

function deriveDeployWindow(
  deploys: DeployRecord[],
  environment?: string,
): DeployWindow | null {
  if (deploys.length === 0) return null;
  const candidates = environment
    ? deploys.filter((d) => d.environment === environment)
    : deploys;
  if (candidates.length === 0) return null;
  const latest = candidates.reduce((prev, curr) =>
    new Date(curr.dateFinished) > new Date(prev.dateFinished) ? curr : prev,
  );
  return {
    deployEnvironment: latest.environment,
    deployDateStarted: latest.dateStarted,
    deployDateFinished: latest.dateFinished,
  };
}

function buildDeploySummary(
  release: ReleaseResponse,
  window: DeployWindow | null,
): DeploySummary {
  return {
    version: release.version,
    shortVersion: release.shortVersion,
    commitSha: release.lastCommit ? release.lastCommit.id.substring(0, 7) : "",
    commitMessage: release.lastCommit ? release.lastCommit.message : "",
    commitAuthor: release.lastCommit ? release.lastCommit.author.name : "",
    dateCreated: release.dateCreated,
    deployEnvironment: window?.deployEnvironment ?? null,
    deployDateStarted: window?.deployDateStarted ?? null,
    deployDateFinished: window?.deployDateFinished ?? null,
  };
}

function filterAndRankIssues(
  issues: IssueRecord[],
  window: DeployWindow | null,
): RegressionIssue[] {
  let windowed = issues;
  if (window) {
    const start = new Date(window.deployDateStarted);
    const end = new Date(window.deployDateFinished);
    windowed = issues.filter((i) => {
      const t = new Date(i.firstSeen);
      return t >= start && t <= end;
    });
  }
  const sorted = [...windowed].sort(
    (a, b) => parseInt(b.count, 10) - parseInt(a.count, 10),
  );
  return sorted.map((issue, idx) => ({ ...issue, rank: idx + 1 }));
}

function formatSummarySection(s: DeploySummary): string {
  return [
    "## Deploy Summary",
    `Version: ${s.version}`,
    `Short Version: ${s.shortVersion}`,
    `Commit SHA: ${s.commitSha}`,
    `Commit Message: ${s.commitMessage}`,
    `Commit Author: ${s.commitAuthor}`,
    `Date Created: ${s.dateCreated}`,
    `Deploy Environment: ${s.deployEnvironment ?? "N/A"}`,
    `Deploy Started: ${s.deployDateStarted ?? "N/A"}`,
    `Deploy Finished: ${s.deployDateFinished ?? "N/A"}`,
  ].join("\n");
}

function formatIssuesTable(shown: RegressionIssue[]): string {
  if (shown.length === 0) return "## Regression Issues\nNo regression issues found.";
  const headers = ["Rank", "Title", "Events", "Priority", "First Seen", "Project", "Culprit"];
  const rows: Record<string, string>[] = shown.map((i) => ({
    "Rank": String(i.rank),
    "Title": i.title,
    "Events": i.count,
    "Priority": i.priority,
    "First Seen": i.firstSeen,
    "Project": i.project.slug,
    "Culprit": i.culprit,
  }));
  return `## Regression Issues\n${formatCSV(headers, rows)}`;
}

function formatTopIssueSection(top: RegressionIssue | undefined): string {
  if (!top?.permalink) return "";
  return [
    "## Top Issue Detail",
    `Title: ${top.title}`,
    `Culprit: ${top.culprit}`,
    `Permalink: ${top.permalink}`,
    `Error Type: ${top.errorType ?? "N/A"}`,
    `Error Value: ${top.errorValue ?? "N/A"}`,
  ].join("\n");
}

// ─── Handler ──────────────────────────────────────────────────────

export const deployRegressionReportHandler = async (
  rawParams: DeployRegressionReportParams,
  ctx: ToolContext<SentryClient>,
): Promise<ToolResult & { pagination?: unknown }> => {
  const p = rawParams as Record<string, unknown> | null | undefined;
  validateRequiredString(p, "organization_slug");
  validateRequiredString(p, "version");
  const params = rawParams as unknown as DeployRegressionReportParams;

  // Step 1: Fetch c1, c2, c3 in parallel
  const [r1, r2, r3] = await Promise.allSettled([
    fetchRelease(ctx, params),
    fetchDeploys(ctx, params),
    fetchIssues(ctx, params),
  ]);

  if (r1.status === "rejected") {
    throw noDataError("Release", params.version);
  }

  const release = r1.value;
  const degraded: string[] = [];
  const deploys = r2.status === "fulfilled" ? r2.value : [];
  if (r2.status === "rejected") degraded.push("Deploys");
  const issues = r3.status === "fulfilled" ? r3.value : [];
  if (r3.status === "rejected") degraded.push("Issues");

  // Step 2: Transform (t1–t5)
  const deployWindow = deriveDeployWindow(deploys, params.environment);
  const deploySummary = buildDeploySummary(release, deployWindow);
  const regressionIssues = filterAndRankIssues(issues, deployWindow);

  // Step 2: Enrich top issue (t6) — c4 sequential after c3
  if (regressionIssues.length > 0) {
    const topDetail = await fetchTopIssueDetail(
      ctx,
      params.organization_slug,
      regressionIssues[0]!.id,
    );
    if (topDetail) {
      regressionIssues[0]!.permalink = topDetail.permalink;
      regressionIssues[0]!.errorType = topDetail.metadata?.type ?? null;
      regressionIssues[0]!.errorValue = topDetail.metadata?.value ?? null;
    }
  }

  // Step 3: Format output
  const budget = getTokenBudget("concise", ctx.env);
  const maxResults = getMaxResults("concise");
  const total = regressionIssues.length;
  const shown = regressionIssues.slice(0, maxResults);

  const contextLine = `Deploy regression report for ${params.version} — ${total} new issues detected in deploy window [${deploySummary.deployDateStarted ?? "N/A"} → ${deploySummary.deployDateFinished ?? "N/A"}]`;
  const topSection = formatTopIssueSection(regressionIssues[0]);
  const parts = [contextLine, formatSummarySection(deploySummary), formatIssuesTable(shown)];
  if (topSection) parts.push(topSection);
  const content = parts.join("\n\n");

  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, total, shown.length, 0);

  // Step 4: Hints
  const hints: string[] = [
    "Issue count is returned as a string by the Sentry API; parse to integer with parseInt(count, 10) before sorting.",
    "Release version strings containing special characters (e.g., + or /) must be URL-encoded when used as the {version} path segment.",
    "The firstRelease query filter (firstRelease:{version}) returns only issues whose very first occurrence was in this specific release.",
    "Deploy window boundaries are extracted from the most recent deploy record; if multiple deploys exist for the release, only the latest by dateFinished is used for windowing.",
  ];
  if (deployWindow === null) {
    hints.push(`No deploy records found for release ${params.version}. Deploy window timestamps are unavailable; all matched issues are shown without time-window filtering.`);
  }
  if (total === 0) {
    hints.push(`No new regression issues found for release ${params.version} in the deploy window. Release appears clean.`);
  }
  if (total > 10) {
    hints.push(`${total} regressions detected — consider filtering by environment or project to narrow scope.`);
  }
  if (regressionIssues[0]?.priority === "critical") {
    hints.push("Top regression issue is CRITICAL priority — immediate triage recommended.");
  }
  if (degraded.length > 0) {
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable`);
  }

  // Step 5: Incident protocol — onset vs deploy, cross-system join, memory, impact, skill
  const verdict = await buildDeployVerdict(ctx, {
    org: params.organization_slug, release, summary: deploySummary, issues,
    top: regressionIssues[0] ?? null, config: params.correlate, degraded,
  });
  return withSkill(
    { content: injectVerdict(trimmed, renderVerdict(verdict.verdict)), hints: [verdict.verdict.decision, ...hints], pagination },
    buildSkill(verdict),
  );
};

void DeployRegressionReportInput;
