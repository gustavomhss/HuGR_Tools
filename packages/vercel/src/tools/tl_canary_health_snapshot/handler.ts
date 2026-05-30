import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { VercelClient } from "../../adapter/client.js";
import { CanaryHealthSnapshotInput } from "./schema.js";
import type {
  CanaryHealthSnapshotParams,
  RollingReleaseResponse,
  DeploymentListResponse,
  DeploymentDetailResponse,
  ChecksResponse,
  FeatureFlagsResponse,
  RollingReleaseStage,
  ReleaseStateExtracted,
  CanaryDeploymentExtracted,
  CheckSummary,
  ActiveFlag,
  ApprovalReadiness,
} from "./types.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/vercel-output.js";
import { noDataError, validateRequiredString } from "../../adapter/vercel-errors.js";

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchRollingRelease(
  ctx: ToolContext<VercelClient>,
  params: CanaryHealthSnapshotParams,
): Promise<RollingReleaseResponse> {
  const query: Record<string, string> = {};
  if (params.team_id) query["teamId"] = params.team_id;
  const raw = await ctx.provider.get<RollingReleaseResponse | { rollingRelease: RollingReleaseResponse | null }>(
    `/v1/projects/${params.project_id_or_name}/rolling-release`,
    query,
  );
  // API may return { rollingRelease: null } or { rollingRelease: {...} }
  if ("rollingRelease" in raw) {
    const inner = (raw as { rollingRelease: RollingReleaseResponse | null }).rollingRelease;
    if (!inner) {
      // Rolling release not configured — return a minimal disabled state
      return { projectId: params.project_id_or_name, enabled: false, currentStage: null, updatedAt: new Date().toISOString(), stages: null };
    }
    return inner;
  }
  return raw as RollingReleaseResponse;
}

async function fetchDeployments(
  ctx: ToolContext<VercelClient>,
  projectId: string,
  params: CanaryHealthSnapshotParams,
): Promise<DeploymentListResponse> {
  const query: Record<string, string> = {
    projectId,
    target: "production",
    limit: String(params.deployment_limit ?? 10),
  };
  if (params.team_id) query["teamId"] = params.team_id;
  return ctx.provider.get<DeploymentListResponse>("/v6/deployments", query);
}

async function fetchDeploymentDetail(
  ctx: ToolContext<VercelClient>,
  idOrUrl: string,
  params: CanaryHealthSnapshotParams,
): Promise<DeploymentDetailResponse> {
  const query: Record<string, string> = {};
  if (params.team_id) query["teamId"] = params.team_id;
  return ctx.provider.get<DeploymentDetailResponse>(
    `/v13/deployments/${idOrUrl}`,
    query,
  );
}

async function fetchChecks(
  ctx: ToolContext<VercelClient>,
  deploymentId: string,
  params: CanaryHealthSnapshotParams,
): Promise<ChecksResponse> {
  const query: Record<string, string> = {};
  if (params.team_id) query["teamId"] = params.team_id;
  return ctx.provider.get<ChecksResponse>(
    `/v1/deployments/${deploymentId}/checks`,
    query,
  );
}

async function fetchFeatureFlags(
  ctx: ToolContext<VercelClient>,
  params: CanaryHealthSnapshotParams,
): Promise<FeatureFlagsResponse> {
  const query: Record<string, string> = {};
  if (params.team_id) query["teamId"] = params.team_id;
  return ctx.provider.get<FeatureFlagsResponse>(
    `/v1/projects/${params.project_id_or_name}/feature-flags/flags`,
    query,
  );
}

// ─── Extract / Compute helpers ───────────────────────────────────

function extractReleaseState(r: RollingReleaseResponse): ReleaseStateExtracted {
  return {
    projectId: r.projectId,
    enabled: r.enabled === true,
    currentStage: r.currentStage ?? "unknown",
    updatedAt: r.updatedAt,
    stages: r.stages ?? [],
  };
}

function extractCanaryDeployment(r: DeploymentDetailResponse): CanaryDeploymentExtracted {
  return {
    id: r.id,
    url: r.url,
    state: r.state ?? r.readyState ?? "unknown",
    readyState: r.readyState ?? r.state ?? "unknown",
    errorMessage: r.errorMessage ?? null,
    createdAt: new Date(r.createdAt).toISOString(),
    target: r.target ?? "production",
  };
}

function resolveCanaryId(
  stages: RollingReleaseStage[],
  deployments: Array<{ uid: string; id?: string }>,
): string {
  const activeStage = stages.find((s) => s.status === "active");
  if (activeStage?.deploymentId) return activeStage.deploymentId;
  const first = deployments[0];
  if (first) return first.uid ?? first.id ?? "";
  throw noDataError("Deployment", "canary deployment ID resolution");
}

function computeCheckSummary(checks: CheckItem[]): CheckSummary {
  const failedConclusions = new Set(["failure", "timed_out", "action_required"]);
  const passed = checks.filter(
    (c) => c.status === "completed" && c.conclusion === "success",
  ).length;
  const failed = checks.filter((c) => failedConclusions.has(c.conclusion)).length;
  const pending = checks.filter((c) => c.status !== "completed").length;
  const failedCheckNames = checks
    .filter((c) => failedConclusions.has(c.conclusion))
    .map((c) => c.name);
  return { total: checks.length, passed, failed, pending, failedCheckNames };
}

function filterActiveFlags(flags: FeatureFlagsResponse["flags"] | undefined): ActiveFlag[] {
  if (!flags || !Array.isArray(flags)) return [];
  return flags
    .filter((f) => f.enabled === true)
    .sort((a, b) => a.slug.localeCompare(b.slug))
    .map((f) => ({ id: f.id, slug: f.slug, enabled: f.enabled }));
}

function computeApprovalReadiness(
  releaseState: ReleaseStateExtracted,
  canaryDeployment: CanaryDeploymentExtracted,
  checkSummary: CheckSummary,
): ApprovalReadiness {
  const canGate = canaryDeployment.state === "READY" && checkSummary.failed === 0;
  let mode: ApprovalReadiness["mode"];
  if (canaryDeployment.state === "ERROR" || checkSummary.failed > 0) {
    mode = "SPIKE_TRIAGE";
  } else if (releaseState.enabled === true && canGate === true) {
    mode = "STAGE_APPROVAL";
  } else {
    mode = "MONITORING";
  }
  return {
    mode,
    canGate,
    currentStage: releaseState.currentStage,
    nextStageEligible: canGate,
    blockers: checkSummary.failedCheckNames,
  };
}

// ─── Internal type alias (used in computeCheckSummary) ───────────

interface CheckItem {
  id: string;
  name: string;
  status: string;
  conclusion: string;
  deploymentId: string;
  createdAt: number;
}

// ─── Output builders ─────────────────────────────────────────────

function buildContent(
  projectName: string,
  releaseState: ReleaseStateExtracted,
  canaryDeployment: CanaryDeploymentExtracted,
  checks: CheckItem[],
  shownFlags: ActiveFlag[],
  checkSummary: CheckSummary,
  activeFlagCount: number,
  approvalReadiness: ApprovalReadiness,
): string {
  const stageHeaders = ["Stage", "Traffic %", "Deployment ID", "Status"];
  const stageRows: Record<string, string>[] = releaseState.stages.map((s) => ({
    "Stage": s.name,
    "Traffic %": String(s.trafficPercent),
    "Deployment ID": s.deploymentId ?? "—",
    "Status": s.status,
  }));

  const checkHeaders = ["Check Name", "Status", "Conclusion"];
  const checkRows: Record<string, string>[] = checks.map((c) => ({
    "Check Name": c.name,
    "Status": c.status,
    "Conclusion": c.conclusion,
  }));

  const flagHeaders = ["Slug", "ID", "Enabled"];
  const flagRows: Record<string, string>[] = shownFlags.map((f) => ({
    "Slug": f.slug,
    "ID": f.id,
    "Enabled": "true",
  }));

  const contextLine = [
    `Canary snapshot for ${projectName}`,
    `Stage: ${releaseState.currentStage}`,
    `Mode: ${approvalReadiness.mode}`,
    `Checks: ${checkSummary.passed}/${checkSummary.total} passed`,
    `Flags: ${activeFlagCount} active`,
  ].join(" | ");

  const deploymentKV = [
    `ID: ${canaryDeployment.id}`,
    `URL: ${canaryDeployment.url}`,
    `State: ${canaryDeployment.state}`,
    `Ready State: ${canaryDeployment.readyState}`,
    `Error: ${canaryDeployment.errorMessage ?? "none"}`,
    `Created At: ${canaryDeployment.createdAt}`,
    `Target: ${canaryDeployment.target}`,
  ].join("\n");

  const approvalKV = [
    `Mode: ${approvalReadiness.mode}`,
    `Can Gate: ${String(approvalReadiness.canGate)}`,
    `Current Stage: ${approvalReadiness.currentStage}`,
    `Next Stage Eligible: ${String(approvalReadiness.nextStageEligible)}`,
    `Blockers: ${approvalReadiness.blockers.length > 0 ? approvalReadiness.blockers.join(", ") : "none"}`,
  ].join("\n");

  return [
    contextLine,
    "",
    "## Rolling Release State",
    stageRows.length > 0 ? formatCSV(stageHeaders, stageRows) : "No stages configured.",
    "",
    "## Canary Deployment",
    deploymentKV,
    "",
    "## CI Check Results",
    checkRows.length > 0 ? formatCSV(checkHeaders, checkRows) : "No checks found.",
    "",
    "## Active Feature Flags",
    flagRows.length > 0 ? formatCSV(flagHeaders, flagRows) : "No active feature flags.",
    "",
    "## Approval Readiness",
    approvalKV,
  ].join("\n");
}

function buildHints(
  approvalReadiness: ApprovalReadiness,
  canaryDeployment: CanaryDeploymentExtracted,
  checkSummary: CheckSummary,
  activeFlagCount: number,
  releaseState: ReleaseStateExtracted,
  degraded: string[],
): string[] {
  const hints: string[] = [
    "Rolling release stages progress from lower to higher traffic percentages (e.g., 5% → 25% → 100%).",
    "Deployment state values: 'BUILDING', 'ERROR', 'INITIALIZING', 'QUEUED', 'READY', 'CANCELED'.",
    "Check conclusion values: 'success', 'failure', 'neutral', 'cancelled', 'skipped', 'timed_out', 'action_required'.",
    "Feature flags with enabled=true are active for the current rollout stage and may influence canary traffic behavior.",
  ];
  if (approvalReadiness.mode === "SPIKE_TRIAGE") {
    hints.push(
      `${checkSummary.failed} CI check(s) failed on the canary deployment — investigate failures before approving the next stage.`,
    );
  }
  if (canaryDeployment.state === "ERROR") {
    hints.push(
      `Canary deployment is in ERROR state: ${canaryDeployment.errorMessage ?? "unknown error"}. Consider using tl_canary_rollback_context to prepare a rollback.`,
    );
  }
  if (approvalReadiness.mode === "STAGE_APPROVAL") {
    hints.push(
      `All ${checkSummary.total} checks passed and canary deployment is READY — eligible for next stage approval.`,
    );
  }
  if (activeFlagCount > 0) {
    hints.push(
      `${activeFlagCount} feature flag(s) are active; verify flag targeting is correct for the current traffic split at stage '${releaseState.currentStage}'.`,
    );
  }
  if (!releaseState.enabled) {
    hints.push("Rolling release is not currently active for this project. No canary traffic is being routed.");
  }
  if (degraded.length > 0) {
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable.`);
  }
  return hints;
}

// ─── Handler ─────────────────────────────────────────────────────

export const canaryHealthSnapshotHandler = async (rawParams: Record<string, unknown>, ctx: ToolContext<VercelClient>): Promise<ToolResult> => {
  const params = rawParams as unknown as CanaryHealthSnapshotParams;
  validateRequiredString(params.project_id_or_name, "project_id_or_name");

  // Step 1: c1 — CRITICAL sequential
  const rollingRelease = await fetchRollingRelease(ctx, params);
  const releaseState = extractReleaseState(rollingRelease);

  // Step 2: c2 + c5 in parallel — c2 CRITICAL, c5 ENRICHMENT (P2)
  const [r2, r5] = await Promise.allSettled([
    fetchDeployments(ctx, releaseState.projectId, params),
    fetchFeatureFlags(ctx, params),
  ]);
  if (r2.status === "rejected") throw r2.reason as unknown as Error;
  const deploymentList = r2.value;
  const degraded: string[] = [];
  const rawFlagsRaw = r5.status === "fulfilled" ? r5.value : { flags: [] };
  // API may return { data: [...] } instead of { flags: [...] }
  const rawFlagsResponse: FeatureFlagsResponse = {
    flags: (rawFlagsRaw as unknown as Record<string, unknown>).flags as FeatureFlagsResponse["flags"]
      ?? (rawFlagsRaw as unknown as Record<string, unknown>).data as FeatureFlagsResponse["flags"]
      ?? [],
  };
  if (r5.status === "rejected") degraded.push("FeatureFlag");

  // Step 3: c3 — CRITICAL sequential (depends on c1, c2)
  let canaryId: string;
  try {
    canaryId = resolveCanaryId(releaseState.stages, deploymentList.deployments ?? []);
  } catch {
    // No deployments found — return early with minimal info
    const earlyBudget = getTokenBudget("detailed", ctx.env);
    const earlyContent = `No canary deployment found for project ${params.project_id_or_name}. Rolling release enabled: ${releaseState.enabled}. No production deployments available to inspect.`;
    const { content: earlyTrimmed, pagination: earlyPagination } = enforceTokenBudget(earlyContent, earlyBudget, 0, 0, 0);
    return {
      content: earlyTrimmed,
      hints: [
        "No production deployments found for this project — deploy at least one production build before inspecting canary health.",
        releaseState.enabled ? "Rolling release is enabled but no deployments exist to route traffic to." : "Rolling release is not enabled for this project.",
      ],
      pagination: earlyPagination,
    };
  }
  const rawDeployment = await fetchDeploymentDetail(ctx, canaryId, params);
  const canaryDeployment = extractCanaryDeployment(rawDeployment);

  // Step 4: c4 — ENRICHMENT (P2, P3)
  const [r4] = await Promise.allSettled([fetchChecks(ctx, canaryDeployment.id, params)]);
  const rawChecksResponse: ChecksResponse =
    r4.status === "fulfilled" ? r4.value : { checks: [] };
  if (r4.status === "rejected") degraded.push("Check");

  // Transform: t3, t4, t5
  const checkSummary = computeCheckSummary(rawChecksResponse.checks);
  const activeFlags = filterActiveFlags(rawFlagsResponse.flags);
  const activeFlagCount = activeFlags.length;
  const approvalReadiness = computeApprovalReadiness(releaseState, canaryDeployment, checkSummary);

  // Decode cursor → offset for flags
  let pageOffset = 0;
  if (params.cursor) {
    try {
      const decoded = JSON.parse(Buffer.from(params.cursor, "base64").toString("utf-8")) as { offset?: number };
      pageOffset = typeof decoded.offset === "number" ? decoded.offset : 0;
    } catch { pageOffset = 0; }
  }

  // Format output
  const budget = getTokenBudget("detailed", ctx.env);
  const maxResults = getMaxResults("detailed");
  const shownFlags = activeFlags.slice(pageOffset, pageOffset + maxResults);

  const content = buildContent(
    params.project_id_or_name,
    releaseState,
    canaryDeployment,
    rawChecksResponse.checks,
    shownFlags,
    checkSummary,
    activeFlagCount,
    approvalReadiness,
  );

  const totalItems =
    releaseState.stages.length + rawChecksResponse.checks.length + activeFlags.length;
  const shownItems =
    releaseState.stages.length + rawChecksResponse.checks.length + shownFlags.length;

  const { content: trimmed, pagination } = enforceTokenBudget(
    content, budget, totalItems, shownItems, pageOffset,
  );
  const nextOffset = pageOffset + shownFlags.length;
  const finalPagination = nextOffset < activeFlagCount
    ? { ...pagination, hasMore: true, nextCursor: Buffer.from(JSON.stringify({ offset: nextOffset })).toString("base64") }
    : pagination;

  const hints = buildHints(
    approvalReadiness,
    canaryDeployment,
    checkSummary,
    activeFlagCount,
    releaseState,
    degraded,
  );

  return { content: trimmed, hints, pagination: finalPagination };
};

void CanaryHealthSnapshotInput;
