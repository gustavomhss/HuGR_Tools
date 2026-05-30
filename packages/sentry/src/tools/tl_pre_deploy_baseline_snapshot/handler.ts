import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { SentryClient } from "../../adapter/client.js";
import { PreDeployBaselineSnapshotInput } from "./schema.js";
import type {
  PreDeployBaselineSnapshotParams,
  ProjectResult,
  IssueResult,
  BaselineRow,
} from "./types.js";
import { formatCSV } from "../../adapter/sentry-output.js";
import {
  enforceTokenBudget,
  getTokenBudget,
  getMaxResults,
} from "../../adapter/sentry-output.js";
import { noDataError, validateRequiredString, validateRequiredStringArray } from "../../adapter/sentry-errors.js";

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchProjects(
  ctx: ToolContext<SentryClient>,
  params: { organization_slug: string },
): Promise<ProjectResult[]> {
  return ctx.provider.get<ProjectResult[]>(
    `/organizations/${params.organization_slug}/projects/`,
    {},
  );
}

async function fetchIssuesForProject(
  ctx: ToolContext<SentryClient>,
  params: { organization_slug: string; issue_query?: string; environment?: string },
  projectId: string,
): Promise<IssueResult[]> {
  const queryParams: Record<string, string> = {
    limit: "100",
    query: params.issue_query ?? "is:unresolved",
    project: projectId,
  };
  if (params.environment) {
    queryParams["environment"] = params.environment;
  }
  return ctx.provider.get<IssueResult[]>(
    `/organizations/${params.organization_slug}/issues/`,
    queryParams,
  );
}

async function fetchIssues(
  ctx: ToolContext<SentryClient>,
  params: { organization_slug: string; issue_query?: string; environment?: string },
  projectIds: string[],
): Promise<IssueResult[]> {
  // Sentry requires separate project= params for each project ID (no comma-separation)
  // Fetch per-project in parallel and merge results
  if (projectIds.length === 0) {
    return ctx.provider.get<IssueResult[]>(
      `/organizations/${params.organization_slug}/issues/`,
      { limit: "100", query: params.issue_query ?? "is:unresolved" },
    );
  }
  const results = await Promise.allSettled(
    projectIds.map(id => fetchIssuesForProject(ctx, params, id)),
  );
  const allIssues: IssueResult[] = [];
  for (const r of results) {
    if (r.status === "fulfilled") allIssues.push(...r.value);
  }
  return allIssues;
}

// ─── Compute / Derive helpers ────────────────────────────────────

function partitionProjects(
  projects: ProjectResult[],
  projectSlugs: string[],
): { matchedProjects: ProjectResult[]; unmatchedSlugs: string[] } {
  const slugSet = new Set(projectSlugs);
  const matchedProjects = projects.filter((p) => slugSet.has(p.slug));
  const matchedSlugSet = new Set(matchedProjects.map((p) => p.slug));
  const unmatchedSlugs = projectSlugs.filter((s) => !matchedSlugSet.has(s));
  return { matchedProjects, unmatchedSlugs };
}

function groupIssuesByProjectId(issues: IssueResult[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const issue of issues) {
    const pid = issue.project.id;
    counts.set(pid, (counts.get(pid) ?? 0) + 1);
  }
  return counts;
}

function buildBaseline(
  matchedProjects: ProjectResult[],
  issueCounts: Map<string, number>,
  snapshotAt: string,
): BaselineRow[] {
  return matchedProjects.map((p) => ({
    slug: p.slug,
    name: p.name,
    id: p.id,
    issue_count: issueCounts.get(p.id) ?? 0,
    snapshot_at: snapshotAt,
  }));
}

function buildContent(
  shown: BaselineRow[],
  unmatchedSlugs: string[],
  snapshotAt: string,
  matchedCount: number,
  totalManifestCount: number,
): string {
  const headers = ["Project", "Slug", "Unresolved Issues", "Captured At"];
  const rows: Record<string, string>[] = shown.map((row) => ({
    "Project": row.name,
    "Slug": row.slug,
    "Unresolved Issues": String(row.issue_count),
    "Captured At": row.snapshot_at,
  }));
  const contextLine = `Baseline captured at ${snapshotAt} for ${totalManifestCount} projects (${matchedCount} matched, ${unmatchedSlugs.length} not found in Sentry)`;
  const tableSection = `## Project Baseline Snapshot\n\n${formatCSV(headers, rows)}`;
  let listSection = "";
  if (unmatchedSlugs.length > 0) {
    const listItems = unmatchedSlugs.map((s) => `- ${s}`).join("\n");
    listSection = `\n\n## Unmatched Manifest Entries\n\n${listItems}`;
  }
  return `${contextLine}\n\n${tableSection}${listSection}`;
}

// ─── Handler ─────────────────────────────────────────────────────

export const preDeployBaselineSnapshotHandler = async (
  rawParams: PreDeployBaselineSnapshotParams,
  ctx: ToolContext<SentryClient>,
): Promise<ToolResult & { pagination?: unknown }> => {
  const p = rawParams as Record<string, unknown> | null | undefined;
  validateRequiredString(p, "organization_slug");
  validateRequiredStringArray(p, "project_slugs");
  const params = rawParams as unknown as PreDeployBaselineSnapshotParams;
  const snapshotAt = new Date().toISOString();

  // Step 1: Fetch projects (c1 — CRITICAL)
  const projects = await fetchProjects(ctx, params);
  if (projects.length === 0) {
    throw noDataError("Project", "organization projects");
  }

  // t1: Partition into matched and unmatched
  const { matchedProjects, unmatchedSlugs } = partitionProjects(projects, params.project_slugs);

  // Step 2: Fetch issues (c2 — CRITICAL, depends on c1)
  let issues: IssueResult[] = [];
  if (matchedProjects.length > 0) {
    const matchedIds = matchedProjects.map((p) => p.id);
    issues = await fetchIssues(ctx, params, matchedIds);
  }

  // t2: Group issues by project.id
  const issueCounts = groupIssuesByProjectId(issues);

  // t3: JOIN matched projects with issue counts
  const baseline = buildBaseline(matchedProjects, issueCounts, snapshotAt);

  // t4: SORT by issue_count DESC, then slug ASC
  const sorted = [...baseline].sort((a, b) => {
    const countDiff = b.issue_count - a.issue_count;
    return countDiff !== 0 ? countDiff : a.slug.localeCompare(b.slug);
  });

  // Step 3: Format output
  const budget = getTokenBudget("concise", ctx.env);
  const maxResults = getMaxResults("concise");
  const total = sorted.length;
  const shown = sorted.slice(0, maxResults);

  const content = buildContent(
    shown,
    unmatchedSlugs,
    snapshotAt,
    matchedProjects.length,
    params.project_slugs.length,
  );

  const { content: trimmed, pagination } = enforceTokenBudget(
    content, budget, total, shown.length, 0,
  );

  // Step 4: Hints
  const totalIssueCount = baseline.reduce((sum, row) => sum + row.issue_count, 0);
  const highIssueProjectCount = sorted.filter((p) => p.issue_count > 10).length;

  const hints: string[] = [
    "Issue counts reflect the number of distinct unresolved issues at snapshot capture time. Run this tool immediately before deployment and compare against a post-deploy run to detect regressions.",
    "The 'Unmatched Manifest Entries' section lists project slugs from the manifest that were not found in this Sentry organization. Verify slug spelling or confirm the project has been created in Sentry before deploying.",
  ];

  if (unmatchedSlugs.length > 0) {
    hints.push(
      `${unmatchedSlugs.length} manifest project slug(s) were not found in Sentry — verify slugs before deploying: ${unmatchedSlugs.join(", ")}`,
    );
  }
  if (totalIssueCount === 0) {
    hints.push("No unresolved issues found across all manifest projects — baseline is clean.");
  }
  if (highIssueProjectCount > 0) {
    hints.push(
      `${highIssueProjectCount} project(s) have more than 10 unresolved issues pre-deploy. Review before proceeding with the deployment.`,
    );
  }

  return { content: trimmed, hints, pagination };
};

void PreDeployBaselineSnapshotInput;
