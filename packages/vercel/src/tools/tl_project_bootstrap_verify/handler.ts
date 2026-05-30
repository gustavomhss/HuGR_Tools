import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { VercelClient } from "../../adapter/client.js";
import { ProjectBootstrapVerifyInput } from "./schema.js";
import type {
  ProjectBootstrapVerifyParams,
  ProjectMeta,
  EnvVar,
  CoverageRow,
  DuplicateCheck,
  ProjectListItem,
  ProjectResponse,
  EnvVarsResponse,
  ProjectsListResponse,
  EnvVarDetail,
} from "./types.js";
import { formatCSV } from "../../adapter/vercel-output.js";
import {
  enforceTokenBudget,
  getTokenBudget,
  getMaxResults,
} from "../../adapter/vercel-output.js";
import { noDataError, validateRequiredString } from "../../adapter/vercel-errors.js";

// ─── Fetch helpers ────────────────────────────────────────────────

async function fetchProject(
  ctx: ToolContext<VercelClient>,
  params: ProjectBootstrapVerifyParams,
): Promise<ProjectResponse> {
  const q: Record<string, string> = {};
  if (params.team_id) q["teamId"] = params.team_id;
  return ctx.provider.get<ProjectResponse>(
    `/v1/projects/${params.project_id_or_name}`,
    q,
  );
}

async function fetchEnvVars(
  ctx: ToolContext<VercelClient>,
  params: { projectId: string; teamId?: string },
): Promise<EnvVarsResponse> {
  const q: Record<string, string> = {};
  if (params.teamId) q["teamId"] = params.teamId;
  return ctx.provider.get<EnvVarsResponse>(
    `/v9/projects/${params.projectId}/env`,
    q,
  );
}

async function fetchProjects(
  ctx: ToolContext<VercelClient>,
  params: ProjectBootstrapVerifyParams,
): Promise<ProjectsListResponse> {
  const q: Record<string, string> = { limit: "100" };
  if (params.team_id) q["teamId"] = params.team_id;
  return ctx.provider.get<ProjectsListResponse>(`/v9/projects`, q);
}

async function fetchEnvVarDetail(
  ctx: ToolContext<VercelClient>,
  params: { projectId: string; envId: string; teamId?: string },
): Promise<EnvVarDetail | null> {
  try {
    const q: Record<string, string> = {};
    if (params.teamId) q["teamId"] = params.teamId;
    return await ctx.provider.get<EnvVarDetail>(
      `/v1/projects/${params.projectId}/env/${params.envId}`,
      q,
    );
  } catch {
    return null;
  }
}

// ─── Extract helpers ──────────────────────────────────────────────

function extractProjectMeta(r: ProjectResponse): ProjectMeta {
  return {
    id: r.id,
    name: r.name,
    framework: r.framework ?? null,
    live: r.live ?? false,
    createdAt: r.createdAt,
    buildCommand: r.buildCommand ?? null,
    outputDirectory: r.outputDirectory ?? null,
    rootDirectory: r.rootDirectory ?? null,
  };
}

function extractEnvVarList(r: EnvVarsResponse): EnvVar[] {
  return (r.envs ?? []).map((e) => ({
    id: e.id,
    key: e.key,
    target: e.target ?? [],
    type: e.type,
  }));
}

// ─── Compute helpers ──────────────────────────────────────────────

function computeCoverageMatrix(
  envVarList: EnvVar[],
  requiredKeys: string[],
): CoverageRow[] {
  const keyMap = new Map<string, { targets: Set<string>; type: string }>();
  for (const env of envVarList) {
    const existing = keyMap.get(env.key);
    if (existing) {
      env.target.forEach((t) => existing.targets.add(t));
    } else {
      keyMap.set(env.key, { targets: new Set(env.target), type: env.type });
    }
  }
  for (const key of requiredKeys) {
    if (!keyMap.has(key)) {
      keyMap.set(key, { targets: new Set(), type: "missing" });
    }
  }
  const rows: CoverageRow[] = [];
  for (const [key, { targets, type }] of keyMap) {
    const inDevelopment = targets.has("development");
    const inPreview = targets.has("preview");
    const inProduction = targets.has("production");
    rows.push({
      key,
      inDevelopment,
      inPreview,
      inProduction,
      type,
      fullyCovered: inDevelopment && inPreview && inProduction,
    });
  }
  return rows.sort((a, b) => a.key.localeCompare(b.key));
}

function computeDuplicateCheck(
  projects: ProjectListItem[],
  meta: ProjectMeta,
): DuplicateCheck {
  if (!projects || projects.length === 0) {
    return { duplicateRisk: false, duplicateCount: 0 };
  }
  const others = projects.filter((p) => p.id !== meta.id);
  const duplicateCount = others.filter((p) => p.name === meta.name).length;
  return { duplicateRisk: duplicateCount > 0, duplicateCount };
}

// ─── Format helpers ───────────────────────────────────────────────

function deriveMissingTargets(row: CoverageRow): string[] {
  const missing: string[] = [];
  if (!row.inDevelopment) missing.push("development");
  if (!row.inPreview) missing.push("preview");
  if (!row.inProduction) missing.push("production");
  return missing;
}

function buildOutputContent(
  contextLine: string,
  meta: ProjectMeta,
  headers: string[],
  rows: Record<string, string>[],
  coverageGaps: CoverageRow[],
  dup: DuplicateCheck,
): string {
  const configSection = [
    `Name: ${meta.name}`,
    `Framework: ${meta.framework ?? "(not set)"}`,
    `Live: ${meta.live ? "Yes" : "No"}`,
    `Build Command: ${meta.buildCommand ?? "(not set)"}`,
    `Output Directory: ${meta.outputDirectory ?? "(not set)"}`,
    `Root Directory: ${meta.rootDirectory ?? "(not set)"}`,
    `Created: ${new Date(meta.createdAt).toISOString().split("T")[0]}`,
  ].join("\n");

  const tableSection =
    rows.length === 0
      ? "(no environment variables configured)"
      : formatCSV(headers, rows);

  const gapsSection =
    coverageGaps.length === 0
      ? "(none)"
      : coverageGaps
          .map((g) => `- ${g.key} (missing: ${deriveMissingTargets(g).join(", ")})`)
          .join("\n");

  const statusSection = [
    `Duplicate Risk: ${dup.duplicateRisk ? "Yes" : "No"}`,
    `Duplicate Count: ${String(dup.duplicateCount)}`,
  ].join("\n");

  return [
    contextLine,
    "",
    "**Project Configuration**",
    configSection,
    "",
    "**Environment Variable Coverage Matrix**",
    tableSection,
    "",
    "**Coverage Gaps**",
    gapsSection,
    "",
    "**Bootstrap Status**",
    statusSection,
  ].join("\n");
}

// ─── Handler ──────────────────────────────────────────────────────

export const projectBootstrapVerifyHandler = async (
  rawParams: Record<string, unknown>,
  ctx: ToolContext<VercelClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as ProjectBootstrapVerifyParams;
  validateRequiredString(params.project_id_or_name, "project_id_or_name");

  // Step 1: Parallel fetch c1 (critical) and c3 (enrichment)
  const [r1, r3] = await Promise.allSettled([
    fetchProject(ctx, params),
    fetchProjects(ctx, params),
  ]);

  if (r1.status === "rejected") {
    throw noDataError("Project", params.project_id_or_name);
  }
  const projectMeta = extractProjectMeta(r1.value);
  const projectsList: ProjectListItem[] =
    r3.status === "fulfilled" ? (r3.value.projects ?? []) : [];

  // Step 2: Sequential fetch c2 (critical, depends on c1)
  const envResponse = await fetchEnvVars(ctx, {
    projectId: projectMeta.id,
    teamId: params.team_id,
  });
  const envVarList = extractEnvVarList(envResponse);

  // Step 3: Conditional fetch c4 (enrichment, depends on c2)
  const requiredKeys = params.required_env_keys ?? [];
  if (requiredKeys.length > 0) {
    const firstMatch = envVarList.find((e) => e.key === requiredKeys[0]);
    if (firstMatch) {
      await fetchEnvVarDetail(ctx, {
        projectId: projectMeta.id,
        envId: firstMatch.id,
        teamId: params.team_id,
      });
    }
  }

  // Step 4: Transform (t3, t4, t5)
  const coverageMatrix = computeCoverageMatrix(envVarList, requiredKeys);
  const coverageGaps = coverageMatrix.filter((r) => !r.fullyCovered);
  const duplicateCheck = computeDuplicateCheck(projectsList, projectMeta);

  // Step 5: Format output
  const budget = getTokenBudget("concise", ctx.env);
  const maxResults = getMaxResults("concise");
  const total = coverageMatrix.length;
  const shownRows = coverageMatrix.slice(0, maxResults);
  const fullyCoveredCount = coverageMatrix.filter((r) => r.fullyCovered).length;
  const contextLine = `Bootstrap verification for project ${projectMeta.name} — ${fullyCoveredCount}/${total} env vars fully covered across all 3 environments`;

  const headers = ["Key", "Development", "Preview", "Production", "Status"];
  const csvRows: Record<string, string>[] = shownRows.map((r) => ({
    "Key": r.key,
    "Development": r.inDevelopment ? "✓" : "✗",
    "Preview": r.inPreview ? "✓" : "✗",
    "Production": r.inProduction ? "✓" : "✗",
    "Status": r.fullyCovered ? "Full" : "Partial",
  }));

  const content = buildOutputContent(
    contextLine,
    projectMeta,
    headers,
    csvRows,
    coverageGaps,
    duplicateCheck,
  );

  const { content: trimmed, pagination } = enforceTokenBudget(
    content,
    budget,
    total,
    shownRows.length,
    0,
  );

  // Step 6: Hints
  const hints: string[] = [
    "Environment targets: development, preview, production — all three must be set for full coverage",
    "Encrypted env vars (type=encrypted) show key presence only — actual values are masked in API responses",
    "Env vars with an empty target array may apply to all environments depending on Vercel project settings",
  ];
  if (coverageGaps.length > 0) {
    hints.push(
      `${coverageGaps.length} environment variables have incomplete coverage across the 3 target environments`,
    );
  }
  if (!projectMeta.live) {
    hints.push(
      "Project has no live deployment yet — initial deploy has not completed successfully",
    );
  }
  if (duplicateCheck.duplicateRisk) {
    hints.push(
      `${duplicateCheck.duplicateCount} other project(s) in the team share the same name — verify this is the intended project`,
    );
  }
  if (coverageMatrix.length === 0) {
    hints.push(
      "No environment variables configured — new project has an empty env var set, bootstrap is incomplete",
    );
  }

  return { content: trimmed, hints, pagination };
};

void ProjectBootstrapVerifyInput;
