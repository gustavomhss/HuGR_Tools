import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { VercelClient } from "../../adapter/client.js";
import { FlagStaleAuditInput } from "./schema.js";
import type {
  FlagStaleAuditParams,
  ProjectItem,
  ProjectsResponse,
  FlagsResponse,
  FlagItem,
  FlagDetailResponse,
  FlagAnalyticsResponse,
  EnrichedFlag,
  ProjectSummaryRow,
} from "./types.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/vercel-output.js";
import { noDataError, validateRequiredString } from "../../adapter/vercel-errors.js";

// ─── Concurrency helper ───────────────────────────────────────────

async function runWithConcurrency<T>(
  tasks: Array<() => Promise<T>>,
  limit: number,
): Promise<Array<PromiseSettledResult<T>>> {
  const results: Array<PromiseSettledResult<T>> = [];
  for (let i = 0; i < tasks.length; i += limit) {
    const chunk = tasks.slice(i, i + limit);
    const chunkResults = await Promise.allSettled(chunk.map((t) => t()));
    results.push(...chunkResults);
  }
  return results;
}

// ─── Fetch helpers ────────────────────────────────────────────────

async function fetchProjects(
  ctx: ToolContext<VercelClient>,
  params: FlagStaleAuditParams,
): Promise<ProjectsResponse> {
  return ctx.provider.get<ProjectsResponse>("/v9/projects", {
    teamId: params.team_id,
    limit: String(params.project_limit ?? 100),
  });
}

async function fetchFlagsForProject(
  ctx: ToolContext<VercelClient>,
  projectId: string,
  teamId: string,
): Promise<FlagsResponse> {
  return ctx.provider.get<FlagsResponse>(
    `/v1/projects/${projectId}/feature-flags/flags`,
    { teamId },
  );
}

async function fetchFlagDetail(
  ctx: ToolContext<VercelClient>,
  projectId: string,
  flagId: string,
  teamId: string,
): Promise<FlagDetailResponse> {
  return ctx.provider.get<FlagDetailResponse>(
    `/v1/projects/${projectId}/feature-flags/flags/${flagId}`,
    { teamId },
  );
}

async function fetchFlagAnalytics(
  ctx: ToolContext<VercelClient>,
  projectId: string,
  teamId: string,
): Promise<FlagAnalyticsResponse> {
  return ctx.provider.get<FlagAnalyticsResponse>(
    `/v1/projects/${projectId}/feature-flags/analytics`,
    { teamId },
  );
}

// ─── Compute / Derive helpers ─────────────────────────────────────

function computeAgeDays(createdAt: string): number {
  return Math.floor((Date.now() - new Date(createdAt).getTime()) / (1000 * 60 * 60 * 24));
}

function filterProjects(projects: ProjectItem[], projectIds: string[] | null): ProjectItem[] {
  if (!projectIds || projectIds.length === 0) return projects;
  const idSet = new Set(projectIds);
  return projects.filter((p) => idSet.has(p.id));
}

function computeAllFlags(
  projects: ProjectItem[],
  flagResults: Array<PromiseSettledResult<FlagsResponse>>,
): EnrichedFlag[] {
  const allFlags: EnrichedFlag[] = [];
  for (let i = 0; i < projects.length; i++) {
    const project = projects[i];
    const result = flagResults[i];
    if (!project || !result || result.status === "rejected") continue;
    const rawFlags: FlagItem[] = result.value.flags ?? result.value.items ?? [];
    for (const flag of rawFlags) {
      allFlags.push({
        id: flag.id,
        slug: flag.slug,
        enabled: flag.enabled,
        createdAt: flag.createdAt,
        projectId: flag.projectId,
        projectName: project.name,
        ageDays: computeAgeDays(flag.createdAt),
        updatedAt: null,
        description: null,
        evaluationCount: null,
        lastEvaluatedAt: null,
      });
    }
  }
  return allFlags;
}

function filterStaleFlags(
  allFlags: EnrichedFlag[],
  threshold: number,
  includeDisabled: boolean,
): EnrichedFlag[] {
  return allFlags.filter((f) => {
    if (f.ageDays < threshold) return false;
    if (!includeDisabled && !f.enabled) return false;
    return true;
  });
}

function enrichStaleFlags(
  staleFlags: EnrichedFlag[],
  detailMap: Map<string, FlagDetailResponse | null>,
  analyticsMap: Map<string, FlagAnalyticsResponse | null>,
): EnrichedFlag[] {
  return staleFlags.map((flag) => {
    const detail = detailMap.get(flag.id) ?? null;
    const analytics = analyticsMap.get(flag.projectId) ?? null;
    const evalEntry = analytics?.flagEvaluations?.find((e) => e.flagId === flag.id) ?? null;
    return {
      ...flag,
      updatedAt: detail?.updatedAt ?? null,
      description: detail?.description ?? null,
      evaluationCount: evalEntry?.evaluationCount ?? null,
      lastEvaluatedAt: evalEntry?.lastEvaluatedAt ?? null,
    };
  });
}

function buildProjectSummary(
  allFlags: EnrichedFlag[],
  staleFlags: EnrichedFlag[],
  projects: ProjectItem[],
): ProjectSummaryRow[] {
  const totalByProject = new Map<string, number>();
  for (const f of allFlags) {
    totalByProject.set(f.projectId, (totalByProject.get(f.projectId) ?? 0) + 1);
  }
  const staleByProject = new Map<string, { name: string; count: number }>();
  for (const p of projects) {
    staleByProject.set(p.id, { name: p.name, count: 0 });
  }
  for (const f of staleFlags) {
    const entry = staleByProject.get(f.projectId);
    if (entry) entry.count++;
  }
  return [...staleByProject.entries()]
    .map(([projectId, { name: projectName, count: staleCount }]) => {
      const totalFlagCount = totalByProject.get(projectId) ?? 0;
      const staleRatioPct =
        totalFlagCount === 0 ? 0 : Math.round((staleCount / totalFlagCount) * 100);
      return { projectId, projectName, staleCount, totalFlagCount, staleRatioPct };
    })
    .sort((a, b) => b.staleCount - a.staleCount);
}

// ─── Handler ─────────────────────────────────────────────────────

export const flagStaleAuditHandler = async (rawParams: Record<string, unknown>, ctx: ToolContext<VercelClient>): Promise<ToolResult> => {
  const params = rawParams as unknown as FlagStaleAuditParams;
  validateRequiredString(params.team_id, "team_id");
  const threshold = params.stale_days_threshold ?? 90;

  // Step 1: Fetch c1 (projects) — CRITICAL
  const projectsResp = await fetchProjects(ctx, params);
  const allProjects = projectsResp.projects ?? [];
  if (allProjects.length === 0) {
    throw noDataError("FeatureFlag", `team ${params.team_id} — no projects found`);
  }

  // t1: Extract/filter projects
  const projects = filterProjects(allProjects, params.project_ids ?? null);

  // c2: Fan-out flags per project — CRITICAL, concurrency 5
  const flagResults = await runWithConcurrency(
    projects.map((p) => () => fetchFlagsForProject(ctx, p.id, params.team_id)),
    5,
  );

  // t2: Compute all flags with ageDays
  const allFlags = computeAllFlags(projects, flagResults);

  // t3: Filter stale flags
  const staleFlags = filterStaleFlags(allFlags, threshold, params.include_disabled ?? false);

  // c3: Fan-out flag details for stale candidates — ENRICHMENT, concurrency 5
  const detailResults = await runWithConcurrency(
    staleFlags.map((f) => () => fetchFlagDetail(ctx, f.projectId, f.id, params.team_id)),
    5,
  );
  const detailMap = new Map<string, FlagDetailResponse | null>();
  for (let i = 0; i < staleFlags.length; i++) {
    const flag = staleFlags[i];
    const result = detailResults[i];
    if (flag) detailMap.set(flag.id, result?.status === "fulfilled" ? result.value : null);
  }

  // c4: Fan-out analytics per project — OPTIONAL, concurrency 5
  const analyticsResults = await runWithConcurrency(
    projects.map((p) => () => fetchFlagAnalytics(ctx, p.id, params.team_id)),
    5,
  );
  const analyticsMap = new Map<string, FlagAnalyticsResponse | null>();
  for (let i = 0; i < projects.length; i++) {
    const project = projects[i];
    const result = analyticsResults[i];
    if (project) {
      analyticsMap.set(project.id, result?.status === "fulfilled" ? result.value : null);
    }
  }

  // t4: Enrich stale flags
  const enriched = enrichStaleFlags(staleFlags, detailMap, analyticsMap);

  // t5: Sort by ageDays DESC, slug ASC
  const sorted = [...enriched].sort((a, b) => {
    const diff = b.ageDays - a.ageDays;
    return diff !== 0 ? diff : a.slug.localeCompare(b.slug);
  });

  // t6: Aggregate project summary
  const projectSummary = buildProjectSummary(allFlags, sorted, projects);

  // Format output
  const budget = getTokenBudget("concise", ctx.env);
  const maxResults = getMaxResults("concise");
  const staleCount = sorted.length;
  const projectCount = projects.length;

  const contextLine = `Found ${staleCount} stale flags across ${projectCount} projects (threshold: ${threshold} days)`;

  const summaryHeaders = ["Project", "Stale Flags", "Total Flags", "Stale %"];
  const summaryRows: Record<string, string>[] = projectSummary.map((s) => ({
    "Project": s.projectName,
    "Stale Flags": String(s.staleCount),
    "Total Flags": String(s.totalFlagCount),
    "Stale %": `${s.staleRatioPct}%`,
  }));

  const candidatesHeaders = [
    "Project", "Flag Slug", "Age (days)", "Enabled", "Last Updated", "Eval Count", "Last Evaluated",
  ];
  const shown = sorted.slice(0, maxResults);
  const candidatesRows: Record<string, string>[] = shown.map((f) => ({
    "Project": f.projectName,
    "Flag Slug": f.slug,
    "Age (days)": String(f.ageDays),
    "Enabled": f.enabled ? "true" : "false",
    "Last Updated": f.updatedAt ?? "N/A",
    "Eval Count": f.evaluationCount !== null ? String(f.evaluationCount) : "N/A",
    "Last Evaluated": f.lastEvaluatedAt ?? "N/A",
  }));

  const content = [
    contextLine,
    "",
    "## Project Stale Flag Summary",
    formatCSV(summaryHeaders, summaryRows),
    "",
    "## Stale Flag Candidates",
    formatCSV(candidatesHeaders, candidatesRows),
  ].join("\n");

  const { content: trimmed, pagination } = enforceTokenBudget(
    content, budget, staleCount, shown.length, 0,
  );

  // Hints
  const hints: string[] = [
    "Flag age is computed from createdAt. A flag that was created long ago and never updated is a strong cleanup candidate.",
    "Disabled flags that are also stale are safe to remove — they are not being evaluated in production.",
    "Flags with a high evaluationCount despite old age are still actively used — review before deletion.",
  ];
  if (staleCount === 0) {
    hints.push(
      `No stale flags found exceeding ${threshold} days. Consider lowering the threshold to surface borderline candidates.`,
    );
  }
  if (staleCount > 50) {
    hints.push(`${staleCount} stale flags found — run cleanup in batches by project to reduce risk.`);
  }
  if (projectCount >= (params.project_limit ?? 100)) {
    hints.push(
      `Scanned ${params.project_limit ?? 100} projects (the configured limit). Increase project_limit to audit the full team.`,
    );
  }

  return { content: trimmed, hints, pagination };
};

void FlagStaleAuditInput;
