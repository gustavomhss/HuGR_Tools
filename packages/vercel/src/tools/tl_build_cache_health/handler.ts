import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { VercelClient } from "../../adapter/client.js";
import { BuildCacheHealthInput } from "./schema.js";
import type {
  BuildCacheHealthParams,
  ArtifactStatus,
  DeploymentListResponse,
  DeploymentDetail,
  EnrichedDeployment,
  RegressionAnalysis,
} from "./types.js";
import {
  formatCSV,
  enforceTokenBudget,
  getTokenBudget,
  getMaxResults,
} from "../../adapter/vercel-output.js";
import { noDataError, validateRequiredString } from "../../adapter/vercel-errors.js";

// ─── Fetch helpers ────────────────────────────────────────────────

async function fetchArtifactStatus(
  ctx: ToolContext<VercelClient>,
  params: BuildCacheHealthParams,
): Promise<ArtifactStatus> {
  const queryParams: Record<string, string> = {};
  if (params.team_id) queryParams["teamId"] = params.team_id;
  return ctx.provider.get<ArtifactStatus>("/v8/artifacts/status", queryParams);
}

async function fetchDeployments(
  ctx: ToolContext<VercelClient>,
  params: BuildCacheHealthParams,
): Promise<DeploymentListResponse> {
  const queryParams: Record<string, string> = {
    projectId: params.project_id,
    limit: String(params.limit ?? 10),
  };
  if (params.team_id) queryParams["teamId"] = params.team_id;
  return ctx.provider.get<DeploymentListResponse>("/v6/deployments", queryParams);
}

async function fetchDeploymentDetail(
  ctx: ToolContext<VercelClient>,
  idOrUrl: string,
  teamId?: string | null,
): Promise<DeploymentDetail> {
  const queryParams: Record<string, string> = {};
  if (teamId) queryParams["teamId"] = teamId;
  return ctx.provider.get<DeploymentDetail>(
    `/v13/deployments/${idOrUrl}`,
    queryParams,
  );
}

// ─── Compute helpers ──────────────────────────────────────────────

function computeRegressionAnalysis(deployments: EnrichedDeployment[]): RegressionAnalysis {
  const withDuration = deployments.filter(
    (d): d is EnrichedDeployment & { buildDuration: number } => d.buildDuration !== null,
  );

  if (withDuration.length < 2) {
    return {
      baselineDurationMs: null,
      currentDurationMs: null,
      regressionFactor: null,
      regressionDetected: false,
      regressionOnsetDeployment: null,
      insufficientData: true,
    };
  }

  const currentDurationMs = withDuration[0]!.buildDuration;
  const olderSortedAsc = withDuration
    .slice(1)
    .sort((a, b) => a.createdAt - b.createdAt);
  const baselineSet = olderSortedAsc.slice(0, 3);
  const baselineDurationMs =
    baselineSet.reduce((sum, d) => sum + d.buildDuration, 0) / baselineSet.length;
  const regressionFactor =
    baselineDurationMs > 0 ? currentDurationMs / baselineDurationMs : 1.0;
  const regressionDetected = regressionFactor > 1.3;
  const threshold = baselineDurationMs * 1.3;
  const allAsc = [...withDuration].sort((a, b) => a.createdAt - b.createdAt);
  const onset = allAsc.find((d) => d.buildDuration > threshold) ?? null;

  return {
    baselineDurationMs,
    currentDurationMs,
    regressionFactor,
    regressionDetected,
    regressionOnsetDeployment: onset,
    insufficientData: false,
  };
}

function formatCacheStatusKV(cs: { status: string; enabled: boolean; size: number }): string {
  return [
    "## Artifact Cache Status",
    `Status: ${cs.status}`,
    `Enabled: ${String(cs.enabled)}`,
    `Size: ${cs.size.toLocaleString()} bytes`,
  ].join("\n");
}

function formatRegressionKV(analysis: RegressionAnalysis): string {
  const lines = [
    "## Regression Analysis",
    `Regression Detected: ${String(analysis.regressionDetected)}`,
    `Insufficient Data: ${String(analysis.insufficientData)}`,
  ];
  if (analysis.currentDurationMs != null)
    lines.push(`Current Duration: ${analysis.currentDurationMs}ms`);
  if (analysis.baselineDurationMs != null)
    lines.push(`Baseline Duration: ${analysis.baselineDurationMs.toFixed(0)}ms`);
  if (analysis.regressionFactor != null)
    lines.push(`Regression Factor: ${analysis.regressionFactor.toFixed(2)}`);
  if (analysis.regressionOnsetDeployment) {
    lines.push(`Regression Onset: ${analysis.regressionOnsetDeployment.id}`);
    lines.push(`Onset Commit: ${analysis.regressionOnsetDeployment.gitCommitMessage}`);
  }
  return lines.join("\n");
}

// ─── Handler ──────────────────────────────────────────────────────

export const buildCacheHealthHandler = async (rawParams: Record<string, unknown>, ctx: ToolContext<VercelClient>): Promise<ToolResult> => {
  const params = rawParams as unknown as BuildCacheHealthParams;
  validateRequiredString(params.project_id, "project_id");

  // Step 1: Fetch c1 + c2 in parallel
  const [r1, r2] = await Promise.allSettled([
    fetchArtifactStatus(ctx, params),
    fetchDeployments(ctx, params),
  ]);

  if (r1.status === "rejected") throw noDataError("Artifact", "cache status");
  if (r2.status === "rejected") {
    throw r2.reason instanceof Error ? r2.reason : new Error("Failed to fetch deployments");
  }

  // t1: Extract cache status
  // Vercel /v8/artifacts/status returns minimal shape: { status: "enabled" | "disabled" }
  // 'enabled' and 'size' fields are not returned by the API — derive from status string
  const rawCache = r1.value;
  const cacheStatus = {
    status: rawCache.status ?? "unknown",
    enabled: rawCache.enabled ?? (rawCache.status === "enabled"),
    size: rawCache.size ?? 0,
  };

  // t2: Extract and sort deployments DESC
  const rawDeployments = r2.value.deployments ?? [];
  const deploymentList: EnrichedDeployment[] = rawDeployments
    .map((d) => ({
      id: d.uid ?? d.id,
      url: d.url,
      state: d.state,
      createdAt: d.createdAt,
      buildDuration: d.meta?.buildDuration ?? null,
      gitCommitMessage: d.meta?.gitCommitMessage ?? "",
      gitCommitSha: d.meta?.gitCommitSha ?? "",
      gitBranch: d.meta?.gitBranch ?? "",
      target: d.target ?? "",
    }))
    .sort((a, b) => b.createdAt - a.createdAt);

  // Fetch c3 + c4 (ENRICHMENT) if enough deployments
  let enrichedFirst: DeploymentDetail | null = null;
  let enrichedLast: DeploymentDetail | null = null;
  if (deploymentList.length >= 2) {
    const firstId = deploymentList[0]!.id;
    const lastId = deploymentList[deploymentList.length - 1]!.id;
    const [r3, r4] = await Promise.allSettled([
      fetchDeploymentDetail(ctx, firstId, params.team_id),
      fetchDeploymentDetail(ctx, lastId, params.team_id),
    ]);
    enrichedFirst = r3.status === "fulfilled" ? r3.value : null;
    enrichedLast = r4.status === "fulfilled" ? r4.value : null;
  }

  // t3: Enrich deployments with detail buildDuration
  const enrichedDeployments = deploymentList.map((d) => {
    let buildDuration = d.buildDuration;
    if (enrichedFirst?.id === d.id && enrichedFirst.buildDuration != null)
      buildDuration = enrichedFirst.buildDuration;
    if (enrichedLast?.id === d.id && enrichedLast.buildDuration != null)
      buildDuration = enrichedLast.buildDuration;
    return { ...d, buildDuration };
  });

  // t4: Compute regression analysis
  const regressionAnalysis = computeRegressionAnalysis(enrichedDeployments);

  // Step 3: Format output
  const budget = getTokenBudget("concise", ctx.env);
  const maxResults = getMaxResults("concise");
  const total = enrichedDeployments.length;
  const shown = enrichedDeployments.slice(0, maxResults);

  const contextLine = `Analyzing build cache health for project ${params.project_id} — last ${params.limit} deployments`;
  const cacheSectionStr = formatCacheStatusKV(cacheStatus);

  const headers = ["Deployment ID", "State", "Branch", "Commit", "Build Duration (ms)", "Created At"];
  const rows: Record<string, string>[] = shown.map((d) => ({
    "Deployment ID": d.id,
    "State": d.state,
    "Branch": d.gitBranch,
    "Commit": d.gitCommitMessage,
    "Build Duration (ms)": d.buildDuration != null ? String(d.buildDuration) : "N/A",
    "Created At": new Date(d.createdAt).toISOString(),
  }));
  const deploymentsStr =
    shown.length > 0
      ? `## Recent Deployments (Build Time Trend)\n\n${formatCSV(headers, rows)}`
      : `## Recent Deployments (Build Time Trend)\nNo deployments found for project ${params.project_id}.`;

  const regressionStr = formatRegressionKV(regressionAnalysis);
  const content = `${contextLine}\n\n${cacheSectionStr}\n\n${deploymentsStr}\n\n${regressionStr}`;
  const { content: trimmed, pagination } = enforceTokenBudget(
    content, budget, total, shown.length, 0,
  );

  // Step 4: Hints
  const hints: string[] = [
    "Artifact cache status reflects Turborepo Remote Cache at /v8/artifacts — enable remote caching in turbo.json or via TURBO_REMOTE_CACHE_ENABLED=true env var.",
    "Deployment build duration is sourced from deployment metadata (meta.buildDuration); per-artifact cache hit/miss rates are not exposed through the Vercel REST API.",
  ];
  if (regressionAnalysis.regressionDetected && regressionAnalysis.regressionOnsetDeployment) {
    const factor = regressionAnalysis.regressionFactor?.toFixed(2) ?? "?";
    hints.push(
      `Build time regression detected: current builds are ${factor}x slower than baseline (${regressionAnalysis.currentDurationMs}ms vs ${regressionAnalysis.baselineDurationMs?.toFixed(0)}ms baseline). Regression onset at deployment ${regressionAnalysis.regressionOnsetDeployment.id} — commit: ${regressionAnalysis.regressionOnsetDeployment.gitCommitMessage}.`,
    );
  }
  if (!cacheStatus.enabled)
    hints.push(
      "Artifact cache is disabled — all builds are running without remote cache acceleration. Enable Turborepo Remote Cache to reduce build times.",
    );
  if (regressionAnalysis.insufficientData)
    hints.push(
      "Insufficient build duration data across deployments to compute regression analysis. Deploy more builds or check that meta.buildDuration is populated.",
    );
  if (total === 0)
    hints.push(
      `No deployments found for project ${params.project_id}. Verify the project ID is correct and that deployments exist.`,
    );

  return { content: trimmed, hints, pagination };
};

void BuildCacheHealthInput;
