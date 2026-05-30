import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { SentryClient } from "../../adapter/client.js";
import { ErrorBacklogOverviewInput } from "./schema.js";
import { validateRequiredString } from "../../adapter/sentry-errors.js";
import { sanitizeForOutput } from "../../adapter/sentry-errors.js";
import type { ErrorBacklogOverviewParams, IssueResponse, EnrichedIssue, BacklogSummary } from "./types.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/sentry-output.js";

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchIssuesForProject(
  ctx: ToolContext<SentryClient>,
  orgSlug: string,
  priorityQuery: string,
  limit: number,
  environment: string | undefined,
  projectSlug: string,
): Promise<IssueResponse[]> {
  const queryParams: Record<string, string> = {
    query: priorityQuery,
    limit: String(Math.floor(limit)),
    project: projectSlug,
  };
  if (environment) queryParams["environment"] = environment;
  return ctx.provider.get<IssueResponse[]>(
    `/organizations/${orgSlug}/issues/`,
    queryParams,
  );
}

async function fetchIssues(
  ctx: ToolContext<SentryClient>,
  params: ErrorBacklogOverviewParams,
  priorityQuery: string,
): Promise<IssueResponse[]> {
  const limit = params.limit ?? 25;
  // Sentry requires separate project= params for each project (no comma-separation)
  // Fetch per-project in parallel and merge results
  if (params.project && params.project.length > 0) {
    const results = await Promise.allSettled(
      params.project.map((slug) =>
        fetchIssuesForProject(ctx, params.organization_slug, priorityQuery, limit, params.environment, slug),
      ),
    );
    const allIssues: IssueResponse[] = [];
    for (const r of results) {
      if (r.status === "fulfilled") allIssues.push(...r.value);
    }
    return allIssues;
  }
  // No project filter — fetch all
  const queryParams: Record<string, string> = {
    query: priorityQuery,
    limit: String(Math.floor(limit)),
  };
  if (params.environment) queryParams["environment"] = params.environment;
  return ctx.provider.get<IssueResponse[]>(
    `/organizations/${params.organization_slug}/issues/`,
    queryParams,
  );
}

// ─── Compute / Derive helpers ────────────────────────────────────

function enrichIssues(issues: IssueResponse[], stalenessDays: number): EnrichedIssue[] {
  const now = Date.now();
  return issues.map((issue) => {
    const staleDays = Math.floor((now - new Date(issue.lastSeen).getTime()) / 86400000);
    return { ...issue, staleDays, isStale: staleDays > stalenessDays, hasOwner: issue.assignee != null };
  });
}

function computeSummary(p1: EnrichedIssue[], p2: EnrichedIssue[]): BacklogSummary {
  const all = [...p1, ...p2];
  return {
    totalP1: p1.length,
    totalP2: p2.length,
    staleCount: all.filter((i) => i.isStale).length,
    unassignedCount: all.filter((i) => !i.hasOwner).length,
  };
}

function buildRows(issues: EnrichedIssue[]): Record<string, string>[] {
  return issues.map((issue) => ({
    "ID": issue.id,
    "Title": issue.title,
    "Project": issue.project.name,
    "Last Seen": issue.lastSeen.slice(0, 10),
    "Age (days)": String(issue.staleDays),
    "Assignee": issue.assignee?.name ?? "Unassigned",
  }));
}

// ─── Handler ─────────────────────────────────────────────────────

export const errorBacklogOverviewHandler = async (
  rawParams: ErrorBacklogOverviewParams,
  ctx: ToolContext<SentryClient>,
): Promise<ToolResult & { pagination?: unknown }> => {
  const p = rawParams as Record<string, unknown> | null | undefined;
  validateRequiredString(p, "organization_slug");
  const params = rawParams as unknown as ErrorBacklogOverviewParams;

  // Step 1: Fetch (2 CRITICAL calls — FAIL_FAST)
  const [r1, r2] = await Promise.allSettled([
    fetchIssues(ctx, params, "is:unresolved issue.priority:high"),
    fetchIssues(ctx, params, "is:unresolved issue.priority:medium"),
  ]);
  if (r1.status === "rejected") throw r1.reason as Error;
  if (r2.status === "rejected") throw r2.reason as Error;
  const p1Issues = r1.value;
  const p2Issues = r2.value;

  // Step 2: Transform
  const staleDaysThreshold = params.staleness_days ?? 7;
  const enrichedP1 = enrichIssues(p1Issues, staleDaysThreshold);
  const enrichedP2 = enrichIssues(p2Issues, staleDaysThreshold);
  const summary = computeSummary(enrichedP1, enrichedP2);
  const sortedP1 = [...enrichedP1].sort(
    (a, b) => new Date(b.lastSeen).getTime() - new Date(a.lastSeen).getTime(),
  );
  const sortedP2 = [...enrichedP2].sort(
    (a, b) => new Date(b.lastSeen).getTime() - new Date(a.lastSeen).getTime(),
  );

  // Step 3: Format output
  const budget = getTokenBudget("concise", ctx.env);
  const maxResults = getMaxResults("concise");
  const total = summary.totalP1 + summary.totalP2;
  const shownP1 = sortedP1.slice(0, maxResults);
  const shownP2 = sortedP2.slice(0, maxResults);
  const headers = ["ID", "Title", "Project", "Last Seen", "Age (days)", "Assignee"];
  const contextLine = `Showing ${shownP1.length} P1 and ${shownP2.length} P2 unresolved issues for ${sanitizeForOutput(params.organization_slug)}`;
  const summaryKV = [
    `Total P1: ${summary.totalP1}`,
    `Total P2: ${summary.totalP2}`,
    `Stale Issues: ${summary.staleCount}`,
    `Unassigned Issues: ${summary.unassignedCount}`,
  ].join("\n");
  const content = [
    contextLine, "",
    "## P1 Issues (High Priority)",
    formatCSV(headers, buildRows(shownP1)), "",
    "## P2 Issues (Medium Priority)",
    formatCSV(headers, buildRows(shownP2)), "",
    "## Backlog Summary",
    summaryKV,
  ].join("\n");
  const { content: trimmed, pagination } = enforceTokenBudget(
    content, budget, total, shownP1.length + shownP2.length, 0,
  );

  // Step 4: Hints
  const hints: string[] = [
    "Sentry priority values used by this tool: high=P1, medium=P2. Critical and low priority issues are excluded.",
    "Staleness is computed client-side from the issue lastSeen timestamp against the staleness_days threshold (default: 7 days).",
    "Ownership gap: issues where assignee is null have no user or team owner assigned in Sentry.",
  ];
  if (summary.staleCount > 0) {
    hints.push(`${summary.staleCount} issues have not been seen in ${staleDaysThreshold}+ days — verify if still reproducible before triaging`);
  }
  if (summary.unassignedCount > 0) {
    hints.push(`${summary.unassignedCount} issues have no assignee — assign owners during this triage session`);
  }
  if (summary.totalP1 === 0 && summary.totalP2 === 0) {
    hints.push("No open P1 or P2 issues found — the backlog is clear");
  }
  if (summary.totalP1 > 10) {
    hints.push(`${summary.totalP1} open P1 issues exceeds the recommended threshold of 10 — consider dedicating sprint capacity to resolution`);
  }

  return { content: trimmed, hints, pagination };
};

void ErrorBacklogOverviewInput;
