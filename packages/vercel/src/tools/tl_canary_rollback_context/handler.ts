import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { VercelClient } from "../../adapter/client.js";
import { CanaryRollbackContextInput } from "./schema.js";
import type { CanaryRollbackContextParams } from "./types.js";
import type {
  RollingReleaseResponse,
  AliasItem,
  AliasListResponse,
  DeploymentSummary,
  DeploymentListResponse,
  DeploymentDetail,
  StableDeploymentDetail,
} from "./types.js";
import { formatCSV } from "../../adapter/vercel-output.js";
import { enforceTokenBudget, getTokenBudget } from "../../adapter/vercel-output.js";
import { noDataError, validateRequiredString, isVercelFeatureError, featureNotAvailableResult } from "../../adapter/vercel-errors.js";

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchRollingRelease(
  ctx: ToolContext<VercelClient>,
  params: { project_id_or_name: string; team_id?: string },
): Promise<RollingReleaseResponse> {
  const q: Record<string, string> = {};
  if (params.team_id) q["teamId"] = params.team_id;
  return ctx.provider.get<RollingReleaseResponse>(
    `/v1/projects/${params.project_id_or_name}/rolling-release`,
    q,
  );
}

async function fetchAliases(
  ctx: ToolContext<VercelClient>,
  params: { team_id?: string },
  projectId: string,
): Promise<AliasListResponse> {
  const q: Record<string, string> = { projectId, limit: "50" };
  if (params.team_id) q["teamId"] = params.team_id;
  return ctx.provider.get<AliasListResponse>("/v4/aliases", q);
}

async function fetchAliasDetail(
  ctx: ToolContext<VercelClient>,
  params: { team_id?: string },
  aliasId: string,
): Promise<AliasItem> {
  const q: Record<string, string> = {};
  if (params.team_id) q["teamId"] = params.team_id;
  return ctx.provider.get<AliasItem>(`/v4/aliases/${aliasId}`, q);
}

async function fetchDeployments(
  ctx: ToolContext<VercelClient>,
  params: { team_id?: string; deployment_limit: number },
  projectId: string,
): Promise<DeploymentListResponse> {
  const q: Record<string, string> = {
    projectId,
    state: "READY",
    target: "production",
    limit: String(params.deployment_limit ?? 10),
  };
  if (params.team_id) q["teamId"] = params.team_id;
  return ctx.provider.get<DeploymentListResponse>("/v6/deployments", q);
}

async function fetchDeploymentDetail(
  ctx: ToolContext<VercelClient>,
  params: { team_id?: string },
  deploymentId: string,
): Promise<DeploymentDetail> {
  const q: Record<string, string> = {};
  if (params.team_id) q["teamId"] = params.team_id;
  return ctx.provider.get<DeploymentDetail>(`/v13/deployments/${deploymentId}`, q);
}

// ─── Derive helpers ──────────────────────────────────────────────

function deriveProductionAlias(aliases: AliasItem[]): AliasItem | null {
  const filtered = aliases
    .filter((a) => !a.alias.endsWith(".vercel.app"))
    .sort((a, b) => b.createdAt - a.createdAt);
  return filtered[0] ?? null;
}

function deriveStableCandidate(
  deployments: DeploymentSummary[],
  updatedAtMs: number,
  stageDeploymentIds: Set<string>,
): DeploymentSummary | null {
  const filtered = deployments
    .filter((d) => d.createdAt < updatedAtMs && !stageDeploymentIds.has(d.id))
    .sort((a, b) => b.createdAt - a.createdAt);
  return filtered[0] ?? null;
}

function deriveStableDeploymentDetail(
  candidate: DeploymentSummary | null,
  enriched: DeploymentDetail | null,
): StableDeploymentDetail | null {
  if (candidate === null) return null;
  if (enriched !== null) {
    return {
      id: enriched.id,
      url: enriched.url,
      state: enriched.state,
      createdAt: enriched.createdAt,
      commitSha: enriched.meta?.githubCommitSha?.slice(0, 7) ?? "N/A",
      commitMessage: enriched.meta?.githubCommitMessage ?? "N/A",
      commitRef: enriched.meta?.githubCommitRef ?? "N/A",
      aliases: enriched.alias ?? [],
    };
  }
  return {
    id: candidate.id,
    url: candidate.url,
    state: candidate.state,
    createdAt: candidate.createdAt,
    commitSha: candidate.meta?.githubCommitSha?.slice(0, 7) ?? "N/A",
    commitMessage: candidate.meta?.githubCommitMessage ?? "N/A",
    commitRef: "N/A",
    aliases: [],
  };
}

function computeRollbackSteps(
  rr: RollingReleaseResponse,
  alias: AliasItem | null,
  stable: StableDeploymentDetail | null,
): string[] {
  const steps: string[] = [
    `Abort rolling release for project ${rr.projectId} — DELETE /v1/projects/${rr.projectId}/rolling-release/config`,
  ];
  if (alias !== null && stable !== null) {
    steps.push(
      `Reassign alias ${alias.alias} from canary deployment ${alias.deploymentId} to stable deployment ${stable.id} — POST /v2/deployments/${stable.id}/aliases with body {alias: ${alias.alias}}`,
    );
  }
  return steps;
}

// ─── Format helpers ──────────────────────────────────────────────

function formatRollingReleaseSection(rr: RollingReleaseResponse, traffic: number): string {
  const stagesSummary = rr.stages
    .map((s) => `${s.id}(${s.traffic}%, ${s.status})`)
    .join(" → ");
  return [
    "## Rolling Release State",
    `Project ID: ${rr.projectId}`,
    `Enabled: ${String(rr.enabled)}`,
    `Current Stage: ${rr.currentStage}`,
    `Stage Traffic: ${traffic}%`,
    `Updated At: ${rr.updatedAt}`,
    `Stages: ${stagesSummary}`,
  ].join("\n");
}

function formatProductionAliasSection(alias: AliasItem | null): string {
  if (alias === null) return "## Production Alias\nNo custom production alias found";
  return [
    "## Production Alias",
    `Alias: ${alias.alias}`,
    `Deployment ID: ${alias.deploymentId}`,
    `Created At: ${new Date(alias.createdAt).toISOString()}`,
  ].join("\n");
}

function formatStableDeploymentSection(stable: StableDeploymentDetail | null): string {
  if (stable === null) {
    return "## Pre-Canary Stable Deployment\nNo pre-canary stable deployment found";
  }
  const headers = ["ID", "URL", "Created At", "Commit SHA", "Commit Message", "Branch"];
  const rows: Record<string, string>[] = [
    {
      "ID": stable.id,
      "URL": stable.url,
      "Created At": new Date(stable.createdAt).toISOString(),
      "Commit SHA": stable.commitSha,
      "Commit Message": stable.commitMessage,
      "Branch": stable.commitRef,
    },
  ];
  return `## Pre-Canary Stable Deployment\n${formatCSV(headers, rows)}`;
}

function formatRollbackStepsSection(steps: string[]): string {
  const lines = steps.map((step, i) => `${i + 1}. ${step}`);
  return ["## Rollback Action Steps", ...lines].join("\n");
}

// ─── Handler ─────────────────────────────────────────────────────

export const canaryRollbackContextHandler = async (rawParams: Record<string, unknown>, ctx: ToolContext<VercelClient>): Promise<ToolResult> => {
  const params = rawParams as unknown as CanaryRollbackContextParams;
  validateRequiredString(params.project_id_or_name, "project_id_or_name");

  // Step 1: Fetch rolling release (c1 — CRITICAL)
  let rollingRelease: RollingReleaseResponse;
  try {
    rollingRelease = await fetchRollingRelease(ctx, params);
  } catch (err) {
    const featureMsg = isVercelFeatureError(err);
    if (featureMsg) return featureNotAvailableResult("Canary Rollback Context", featureMsg);
    throw err;
  }
  if (!rollingRelease?.projectId) {
    return featureNotAvailableResult("Canary Rollback Context", `No rolling release configuration found for project '${params.project_id_or_name}'. Rolling releases must be enabled in project settings before canary deployments can be managed.`);
  }

  const rollingReleaseUpdatedAtMs = new Date(rollingRelease.updatedAt).getTime();
  const stageDeploymentIds = new Set(rollingRelease.stages.map((s) => s.deploymentId));

  // Step 2: Fetch aliases (c2) and deployments (c4) in parallel
  const [r2, r4] = await Promise.allSettled([
    fetchAliases(ctx, params, rollingRelease.projectId),
    fetchDeployments(ctx, params, rollingRelease.projectId),
  ]);

  const degraded: string[] = [];
  const aliasesData = r2.status === "fulfilled" ? r2.value.aliases : [];
  const deploymentsData = r4.status === "fulfilled" ? r4.value.deployments : [];
  if (r2.status === "rejected") degraded.push("Alias");
  if (r4.status === "rejected") degraded.push("Deployment");

  // t2: Derive production alias; t4: Derive stable candidate
  const productionAlias = deriveProductionAlias(aliasesData);
  const stableCandidate = deriveStableCandidate(
    deploymentsData,
    rollingReleaseUpdatedAtMs,
    stageDeploymentIds,
  );

  // Step 3: Fetch alias detail (c3) and deployment detail (c5) in parallel
  const [r3, r5] = await Promise.allSettled([
    productionAlias !== null
      ? fetchAliasDetail(ctx, params, productionAlias.id)
      : Promise.resolve(null as AliasItem | null),
    stableCandidate !== null
      ? fetchDeploymentDetail(ctx, params, stableCandidate.id)
      : Promise.resolve(null as DeploymentDetail | null),
  ]);

  // t3: Production alias detail; t5: Stable deployment detail
  const productionAliasDetail: AliasItem | null =
    r3.status === "fulfilled" ? r3.value : productionAlias;
  const enrichedDetail: DeploymentDetail | null =
    r5.status === "fulfilled" ? r5.value : null;
  const stableDeploymentDetail = deriveStableDeploymentDetail(stableCandidate, enrichedDetail);

  // t6: Rollback steps
  const rollbackSteps = computeRollbackSteps(
    rollingRelease,
    productionAliasDetail,
    stableDeploymentDetail,
  );

  // Format output
  const budget = getTokenBudget("concise", ctx.env);
  const activeStage = rollingRelease.stages.find((s) => s.id === rollingRelease.currentStage);
  const currentTraffic = activeStage?.traffic ?? 0;
  const contextLine = `Rollback context for project ${params.project_id_or_name} — stage ${rollingRelease.currentStage} at ${currentTraffic}% canary traffic`;

  const content = [
    contextLine,
    formatRollingReleaseSection(rollingRelease, currentTraffic),
    formatProductionAliasSection(productionAliasDetail),
    formatStableDeploymentSection(stableDeploymentDetail),
    formatRollbackStepsSection(rollbackSteps),
  ].join("\n\n");

  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, 1, 1, 0);

  // Hints
  const hints: string[] = [
    "Rolling release traffic % represents the share of incoming requests routed to the canary deployment",
    "Production alias reassignment is the Vercel mechanism for switching production traffic between deployments",
    "After rollback, verify the production alias points to the stable deployment ID before closing the incident",
  ];
  if (!rollingRelease.enabled) {
    hints.push(
      "Rolling release is not currently active — it may have already been aborted or completed before this tool was invoked",
    );
  }
  if (stableDeploymentDetail === null || stableCandidate === null) {
    hints.push(
      "No pre-canary stable deployment found in the scanned list — try increasing deployment_limit (default: 20) or verify the project has prior READY production deployments",
    );
  }
  if (productionAliasDetail === null) {
    hints.push(
      "No custom production alias found — the project may use only the default .vercel.app subdomain; rollback can still proceed by targeting the stable deployment directly",
    );
  }
  if (
    productionAliasDetail !== null &&
    stableDeploymentDetail !== null &&
    productionAliasDetail.deploymentId === stableDeploymentDetail.id
  ) {
    hints.push(
      "Production alias already points to the stable deployment — rollback may already be complete or no alias swap occurred during canary promotion",
    );
  }
  if (degraded.length > 0) {
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable`);
  }

  return { content: trimmed, hints, pagination };
};

void CanaryRollbackContextInput;
