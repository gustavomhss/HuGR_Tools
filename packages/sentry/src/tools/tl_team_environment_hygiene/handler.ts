import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { SentryClient } from "../../adapter/client.js";
import { TeamEnvironmentHygieneInput } from "./schema.js";
import { validateRequiredString } from "../../adapter/sentry-errors.js";
import type {
  TeamEnvironmentHygieneParams,
  TeamResponse,
  ProjectItem,
  EnvironmentItem,
  AnnotatedEnvironment,
  ProjectEnvEntry,
  PerProjectSummaryRow,
  HygieneSummary,
  NonStandardEnvRow,
} from "./types.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/sentry-output.js";

const DEFAULT_STANDARD_ENVS = ["production", "staging", "development", "dev", "prod", "test", "qa"];

// ─── Fetch helpers ────────────────────────────────────────────────

async function fetchTeam(
  ctx: ToolContext<SentryClient>,
  params: { organization_slug: string; team_slug: string },
): Promise<TeamResponse> {
  return ctx.provider.get<TeamResponse>(
    `/teams/${params.organization_slug}/${params.team_slug}/`,
  );
}

async function fetchTeamProjects(
  ctx: ToolContext<SentryClient>,
  params: { organization_slug: string; team_slug: string },
): Promise<ProjectItem[]> {
  return ctx.provider.get<ProjectItem[]>(
    `/teams/${params.organization_slug}/${params.team_slug}/projects/`,
  );
}

async function fetchProjectEnvironments(
  ctx: ToolContext<SentryClient>,
  orgSlug: string,
  projectSlug: string,
): Promise<EnvironmentItem[]> {
  return ctx.provider.get<EnvironmentItem[]>(
    `/projects/${orgSlug}/${projectSlug}/environments/`,
  );
}

// ─── Transform helpers ────────────────────────────────────────────

function aggregateAndAnnotate(
  projects: ProjectItem[],
  envResults: PromiseSettledResult<EnvironmentItem[]>[],
  standardSet: Set<string>,
  includeHidden: boolean,
): ProjectEnvEntry[] {
  return projects.map((project, i) => {
    const result = envResults[i];
    const rawEnvs = result?.status === "fulfilled" ? result.value : [];
    const filtered = includeHidden ? rawEnvs : rawEnvs.filter(e => !e.isHidden);
    const environments: AnnotatedEnvironment[] = filtered.map(e => ({
      ...e,
      isNonStandard: !standardSet.has(e.name.toLowerCase()),
    }));
    return { id: project.id, slug: project.slug, name: project.name, platform: project.platform, environments };
  });
}

function buildPerProjectSummary(entries: ProjectEnvEntry[]): PerProjectSummaryRow[] {
  return entries
    .map(pe => ({
      projectSlug: pe.slug,
      projectName: pe.name,
      projectPlatform: pe.platform,
      totalEnvCount: pe.environments.length,
      nonStandardEnvNames: pe.environments.filter(e => e.isNonStandard).map(e => e.name),
      hiddenEnvNames: pe.environments.filter(e => e.isHidden).map(e => e.name),
    }))
    .sort((a, b) => a.projectName.localeCompare(b.projectName));
}

function buildSummary(team: TeamResponse, rows: PerProjectSummaryRow[]): HygieneSummary {
  return {
    teamName: team.name,
    teamSlug: team.slug,
    memberCount: team.memberCount,
    totalProjects: rows.length,
    totalEnvironments: rows.reduce((sum, r) => sum + r.totalEnvCount, 0),
    projectsWithNonStandardEnvs: rows.filter(r => r.nonStandardEnvNames.length > 0).length,
    nonStandardEnvCount: rows.reduce((sum, r) => sum + r.nonStandardEnvNames.length, 0),
  };
}

function buildNonStandardRows(entries: ProjectEnvEntry[]): NonStandardEnvRow[] {
  const rows: NonStandardEnvRow[] = [];
  for (const pe of entries) {
    for (const env of pe.environments) {
      if (env.isNonStandard) {
        rows.push({ projectSlug: pe.slug, projectName: pe.name, envName: env.name, isHidden: env.isHidden });
      }
    }
  }
  return rows.sort((a, b) => a.projectName.localeCompare(b.projectName) || a.envName.localeCompare(b.envName));
}

function formatOutput(
  teamSlug: string,
  summary: HygieneSummary,
  perProjectSummary: PerProjectSummaryRow[],
  nonStandardEnvRows: NonStandardEnvRow[],
  maxResults: number,
): { content: string; shownCount: number } {
  const contextLine = `Showing environment hygiene for team ${teamSlug} across ${summary.totalProjects} projects (${summary.totalEnvironments} total environments)`;
  const kvLines = [
    `Team: ${summary.teamName}`,
    `Slug: ${summary.teamSlug}`,
    `Members: ${String(summary.memberCount)}`,
    `Total Projects: ${String(summary.totalProjects)}`,
    `Total Environments: ${String(summary.totalEnvironments)}`,
    `Non-Standard Envs: ${String(summary.nonStandardEnvCount)}`,
    `Projects with Non-Standard Envs: ${String(summary.projectsWithNonStandardEnvs)}`,
  ].join("\n");
  const shownRows = perProjectSummary.slice(0, maxResults);
  const inventoryHeaders = ["Project", "Platform", "Total Envs", "Non-Standard Names", "Hidden Names"];
  const inventoryRows: Record<string, string>[] = shownRows.map(r => ({
    "Project": r.projectName,
    "Platform": r.projectPlatform,
    "Total Envs": String(r.totalEnvCount),
    "Non-Standard Names": r.nonStandardEnvNames.join(", "),
    "Hidden Names": r.hiddenEnvNames.join(", "),
  }));
  let content = `${contextLine}\n\n## Team Hygiene Summary\n${kvLines}\n\n## Per-Project Environment Inventory\n${formatCSV(inventoryHeaders, inventoryRows)}`;
  if (nonStandardEnvRows.length > 0) {
    const flagHeaders = ["Project", "Environment Name", "Hidden"];
    const flagRows: Record<string, string>[] = nonStandardEnvRows.map(r => ({
      "Project": r.projectName,
      "Environment Name": r.envName,
      "Hidden": r.isHidden ? "yes" : "no",
    }));
    content += `\n\n## Non-Standard Environment Flags\n${formatCSV(flagHeaders, flagRows)}`;
  }
  return { content, shownCount: shownRows.length };
}

function buildHints(summary: HygieneSummary): string[] {
  const hints: string[] = [
    "Standard environment names checked against (case-insensitive): production, staging, development, dev, prod, test, qa. Override with the standard_env_names parameter.",
    "Hidden environments are excluded by default. Set include_hidden=true to include them in the inventory.",
    "The Non-Standard Environment Flags section only appears when at least one non-standard name is detected.",
  ];
  if (summary.nonStandardEnvCount > 0) {
    hints.push(`${String(summary.nonStandardEnvCount)} non-standard environment name(s) detected across ${String(summary.projectsWithNonStandardEnvs)} project(s) — review for naming drift or filter pollution`);
  }
  if (summary.projectsWithNonStandardEnvs === summary.totalProjects && summary.totalProjects > 0) {
    hints.push("Every project in this team has at least one non-standard environment — consider enforcing a naming convention at the organization level");
  }
  if (summary.totalEnvironments === 0 && summary.totalProjects > 0) {
    hints.push("No environments found across any project — projects may not have received any events yet or may be newly created");
  }
  if (summary.totalProjects === 0) {
    hints.push("This team owns no projects — no environment hygiene data to report");
  }
  return hints;
}

// ─── Handler ──────────────────────────────────────────────────────

export const teamEnvironmentHygieneHandler = async (
  rawParams: TeamEnvironmentHygieneParams,
  ctx: ToolContext<SentryClient>,
): Promise<ToolResult & { pagination?: unknown }> => {
  const p = rawParams as Record<string, unknown> | null | undefined;
  validateRequiredString(p, "organization_slug");
  validateRequiredString(p, "team_slug");
  const params = rawParams as unknown as TeamEnvironmentHygieneParams;

  // Step 1: Fetch team (c1) — CRITICAL
  const team = await fetchTeam(ctx, params);

  // Step 2: Fetch team projects (c2) — CRITICAL
  const projects = await fetchTeamProjects(ctx, params);

  // Step 3: Fetch environments per project (c3) — ENRICHMENT, parallel
  const envResults = projects.length > 0
    ? await Promise.allSettled(
        projects.map(p => fetchProjectEnvironments(ctx, params.organization_slug, p.slug)),
      )
    : ([] as PromiseSettledResult<EnvironmentItem[]>[]);

  // t3–t5: Aggregate, filter by visibility, annotate with isNonStandard
  const standardNames = params.standard_env_names ?? DEFAULT_STANDARD_ENVS;
  const standardSet = new Set(standardNames.map(n => n.toLowerCase()));
  const annotated = aggregateAndAnnotate(projects, envResults, standardSet, params.include_hidden ?? false);

  // t6: Per-project summary rows (sorted by project name ASC)
  const perProjectSummary = buildPerProjectSummary(annotated);

  // t7: Overall hygiene summary totals
  const summary = buildSummary(team, perProjectSummary);

  // t8: Flattened non-standard environment flag rows
  const nonStandardEnvRows = buildNonStandardRows(annotated);

  // Format output sections
  const budget = getTokenBudget("concise", ctx.env);
  const maxResults = getMaxResults("concise");
  const { content: rawContent, shownCount } = formatOutput(
    params.team_slug, summary, perProjectSummary, nonStandardEnvRows, maxResults,
  );
  const { content: trimmed, pagination } = enforceTokenBudget(
    rawContent, budget, summary.totalProjects, shownCount, 0,
  );

  const hints = buildHints(summary);

  return { content: trimmed, hints, pagination };
};

void TeamEnvironmentHygieneInput;
