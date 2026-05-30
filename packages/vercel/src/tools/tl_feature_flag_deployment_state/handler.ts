import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { VercelClient } from "../../adapter/client.js";
import { FeatureFlagDeploymentStateInput } from "./schema.js";
import type {
  FeatureFlagDeploymentStateParams,
  ProjectResponse,
  ProjectFlag,
  ProjectFlagsResponse,
  DeploymentResponse,
  DeploymentFlag,
  DeploymentFlagsResponse,
  FlagDetail,
  ProjectMeta,
  DeploymentMeta,
  FlagMatrixEntry,
  DriftSummary,
} from "./types.js";
import {
  formatCSV,
  enforceTokenBudget,
  getTokenBudget,
  getMaxResults,
} from "../../adapter/vercel-output.js";
import { validateRequiredString } from "../../adapter/vercel-errors.js";

// ─── Fetch helpers ────────────────────────────────────────────────

async function fetchProject(
  ctx: ToolContext<VercelClient>,
  params: { project_id_or_name: string; team_id?: string },
): Promise<ProjectResponse> {
  const query: Record<string, string> = {};
  if (params.team_id) query["teamId"] = params.team_id;
  return ctx.provider.get<ProjectResponse>(`/v1/projects/${params.project_id_or_name}`, query);
}

async function fetchProjectFlags(
  ctx: ToolContext<VercelClient>,
  params: { projectId: string; teamId?: string },
): Promise<ProjectFlagsResponse> {
  const query: Record<string, string> = {};
  if (params.teamId) query["teamId"] = params.teamId;
  return ctx.provider.get<ProjectFlagsResponse>(
    `/v1/projects/${params.projectId}/feature-flags/flags`,
    query,
  );
}

async function fetchFlagDetail(
  ctx: ToolContext<VercelClient>,
  params: { projectId: string; flagSlug: string; teamId?: string },
): Promise<FlagDetail> {
  const query: Record<string, string> = {};
  if (params.teamId) query["teamId"] = params.teamId;
  return ctx.provider.get<FlagDetail>(
    `/v1/projects/${params.projectId}/feature-flags/flags/${params.flagSlug}`,
    query,
  );
}

async function fetchDeployment(
  ctx: ToolContext<VercelClient>,
  params: { deployment_id: string; team_id?: string },
): Promise<DeploymentResponse> {
  const query: Record<string, string> = {};
  if (params.team_id) query["teamId"] = params.team_id;
  return ctx.provider.get<DeploymentResponse>(`/v13/deployments/${params.deployment_id}`, query);
}

async function fetchDeploymentFlags(
  ctx: ToolContext<VercelClient>,
  params: { deploymentId: string; teamId?: string },
): Promise<DeploymentFlagsResponse | DeploymentFlag[]> {
  const query: Record<string, string> = {};
  if (params.teamId) query["teamId"] = params.teamId;
  return ctx.provider.get<DeploymentFlagsResponse | DeploymentFlag[]>(
    `/v1/deployments/${params.deploymentId}/feature-flags`,
    query,
  );
}

// ─── Compute / Derive helpers ─────────────────────────────────────

function enrichFlags(
  projectFlags: ProjectFlag[],
  flagDetail: FlagDetail | null,
  flagSlug: string | null,
): ProjectFlag[] {
  if (flagSlug == null || flagDetail == null) return projectFlags;
  return projectFlags.map((f) =>
    f.slug === flagSlug
      ? { ...f, description: flagDetail.description, rules: flagDetail.rules }
      : f,
  );
}

function buildFlagMatrix(
  enrichedFlags: ProjectFlag[],
  deploymentFlagsMap: Map<string, boolean>,
): FlagMatrixEntry[] {
  const projectSlugs = new Set(enrichedFlags.map((f) => f.slug));

  const fromProject: FlagMatrixEntry[] = enrichedFlags.map((f) => {
    const inDeployment = deploymentFlagsMap.has(f.slug);
    const deploymentEnabled = inDeployment ? (deploymentFlagsMap.get(f.slug) ?? null) : null;
    let sync_status: FlagMatrixEntry["sync_status"];
    if (!inDeployment) {
      sync_status = "DEPLOYMENT_MISSING";
    } else if (f.enabled === deploymentEnabled) {
      sync_status = "SYNCED";
    } else {
      sync_status = "DRIFTED";
    }
    return { slug: f.slug, project_enabled: f.enabled, deployment_enabled: deploymentEnabled, sync_status };
  });

  const fromDeployment: FlagMatrixEntry[] = [];
  for (const [slug, enabled] of deploymentFlagsMap) {
    if (!projectSlugs.has(slug)) {
      fromDeployment.push({ slug, project_enabled: null, deployment_enabled: enabled, sync_status: "PROJECT_MISSING" });
    }
  }

  return [...fromProject, ...fromDeployment];
}

function computeDriftSummary(flagMatrix: FlagMatrixEntry[]): DriftSummary {
  const driftedFlags = flagMatrix.filter((f) => f.sync_status !== "SYNCED");
  return {
    driftedFlags,
    overall_status: driftedFlags.length === 0 ? "CLEAN" : "DRIFT_DETECTED",
    flagCount: flagMatrix.length,
  };
}

function buildContent(
  projectMeta: ProjectMeta,
  deploymentMeta: DeploymentMeta,
  flagMatrix: FlagMatrixEntry[],
  driftSummary: DriftSummary,
  maxResults: number,
): string {
  const contextLine = `Showing ${driftSummary.flagCount} flags for project ${projectMeta.name} against deployment ${deploymentMeta.id} | Overall: ${driftSummary.overall_status}`;

  const kvSection = [
    "## Deployment Context",
    `Project: ${projectMeta.name} (${projectMeta.id})`,
    `Framework: ${projectMeta.framework}`,
    `Deployment: ${deploymentMeta.id}`,
    `URL: ${deploymentMeta.url}`,
    `State: ${deploymentMeta.state}`,
    `Target: ${deploymentMeta.target}`,
  ].join("\n");

  const shown = flagMatrix.slice(0, maxResults);
  const headers = ["Flag Slug", "Project Config", "Deployment Runtime", "Sync Status"];
  const rows: Record<string, string>[] = shown.map((f) => ({
    "Flag Slug": f.slug,
    "Project Config": f.project_enabled === null ? "N/A" : f.project_enabled ? "enabled" : "disabled",
    "Deployment Runtime": f.deployment_enabled === null ? "N/A" : f.deployment_enabled ? "enabled" : "disabled",
    "Sync Status": f.sync_status,
  }));
  const tableSection = `## Flag State Matrix\n${formatCSV(headers, rows)}`;

  const driftLines = [
    "## Drift Summary",
    `Overall Status: ${driftSummary.overall_status}`,
    `Total Flags: ${driftSummary.flagCount}`,
    `Drifted: ${driftSummary.driftedFlags.length}`,
  ];
  if (driftSummary.driftedFlags.length > 0) {
    driftLines.push("Drifted Flags:");
    for (const f of driftSummary.driftedFlags) {
      driftLines.push(`  - ${f.slug} (${f.sync_status})`);
    }
  }

  return [contextLine, kvSection, tableSection, driftLines.join("\n")].join("\n\n");
}

// ─── Handler ──────────────────────────────────────────────────────

export const featureFlagDeploymentStateHandler = async (rawParams: Record<string, unknown>, ctx: ToolContext<VercelClient>): Promise<ToolResult> => {
  const params = rawParams as unknown as FeatureFlagDeploymentStateParams;
  validateRequiredString(params.project_id_or_name, "project_id_or_name");
  validateRequiredString(params.deployment_id, "deployment_id");

  // Phase 1: c1 and c4 in parallel
  const [projectResult, deploymentResult] = await Promise.allSettled([
    fetchProject(ctx, params),
    fetchDeployment(ctx, params),
  ]);
  if (projectResult.status === "rejected") throw projectResult.reason;
  if (deploymentResult.status === "rejected") throw deploymentResult.reason;
  const project = projectResult.value;
  const deployment = deploymentResult.value;

  // Phase 2: c2 and c5 in parallel
  const [flagsResult, dFlagsResult] = await Promise.allSettled([
    fetchProjectFlags(ctx, { projectId: project.id, teamId: params.team_id }),
    fetchDeploymentFlags(ctx, { deploymentId: deployment.id, teamId: params.team_id }),
  ]);
  if (flagsResult.status === "rejected") throw flagsResult.reason;
  if (dFlagsResult.status === "rejected") throw dFlagsResult.reason;

  // Phase 3: conditional c3 (ENRICHMENT — degrade gracefully on failure)
  let flagDetail: FlagDetail | null = null;
  if (params.flag_id_or_slug != null) {
    try {
      flagDetail = await fetchFlagDetail(ctx, {
        projectId: project.id,
        flagSlug: params.flag_id_or_slug,
        teamId: params.team_id,
      });
    } catch (_err) {
      // c3 is ENRICHMENT — missing flag detail is non-fatal
    }
  }

  // t1, t2: extract metas
  const projectMeta: ProjectMeta = {
    id: project.id,
    name: project.name,
    framework: project.framework ?? "unknown",
    live: project.live ?? false,
  };
  const deploymentMeta: DeploymentMeta = {
    id: deployment.id,
    url: deployment.url,
    state: deployment.state,
    target: deployment.target ?? "preview",
    createdAt: deployment.createdAt,
  };

  // t3, t4: extract flags and build map
  const projectFlags: ProjectFlag[] = flagsResult.value.flags ?? [];
  const rawDFlags = dFlagsResult.value;
  const dFlagsArray: DeploymentFlag[] = Array.isArray(rawDFlags)
    ? rawDFlags
    : (rawDFlags.flags ?? []);
  const deploymentFlagsMap = new Map<string, boolean>(
    dFlagsArray.map((f) => [f.slug, f.enabled]),
  );

  // t5, t6, t7: enrich, join, compute
  const enriched = enrichFlags(projectFlags, flagDetail, params.flag_id_or_slug ?? null);
  const flagMatrix = buildFlagMatrix(enriched, deploymentFlagsMap);
  const driftSummary = computeDriftSummary(flagMatrix);

  // Format output
  const budget = getTokenBudget("concise", ctx.env);
  const maxResults = getMaxResults("concise");
  const content = buildContent(projectMeta, deploymentMeta, flagMatrix, driftSummary, maxResults);
  const shown = Math.min(flagMatrix.length, maxResults);
  const { content: trimmed, pagination } = enforceTokenBudget(
    content, budget, flagMatrix.length, shown, 0,
  );

  // Hints
  const hints: string[] = [
    "SYNCED = project config enabled state matches deployment runtime enabled state for this flag.",
    "DRIFTED = project config and deployment runtime enabled states differ — a new deployment is required to propagate the change.",
    "DEPLOYMENT_MISSING = flag exists in project config but was not found in the deployment snapshot — redeploy required to activate.",
    "PROJECT_MISSING = flag exists in the deployment runtime but has been removed from project config since this deployment was created.",
  ];
  if (driftSummary.driftedFlags.length > 0) {
    hints.push(`${driftSummary.driftedFlags.length} flag(s) show config-to-runtime drift. Trigger a new deployment to sync project config to the runtime.`);
  }
  if (deploymentMeta.state !== "READY") {
    hints.push(`Deployment ${deploymentMeta.id} is in state '${deploymentMeta.state}' — flag runtime state may be unreliable until the deployment reaches READY state.`);
  }
  if (deploymentMeta.target !== "production") {
    hints.push(`Deployment target is '${deploymentMeta.target}' not 'production' — verify this is the intended environment for your rollout or kill-switch check.`);
  }

  return { content: trimmed, hints, pagination };
};

void FeatureFlagDeploymentStateInput;
