import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { CloudflareClient } from "../../adapter/client";
import { BuildPipelineInvestigationInput } from "./schema.js";
import type {
  BuildPipelineInvestigationParams,
  Deployment,
  DeploymentDetail,
  BuildLogEntry,
  PagesProjectRaw,
  LatestFailedDeployment,
  ProjectConfig,
  PatternAnalysis,
  ConfigComparison,
  Diagnosis,
} from "./types.js";
import { formatCSV } from "../../formatter/output.js";
import { enforceTokenBudget, getTokenBudget, getMaxResults } from "../../formatter/output.js";
import { noDataError } from "../../formatter/errors.js";
import type { CloudflareClient, CloudflareResponse } from "../../adapter/client";

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchDeployments(
  ctx: ToolContext<CloudflareClient>,
  params: BuildPipelineInvestigationParams,
): Promise<CloudflareResponse<Deployment[]>> {
  const queryParams: Record<string, string> = {
    per_page: String(params.build_count ?? 5),
    env: params.environment ?? "production",
  };
  return ctx.provider.get<Deployment[]>(
    `/accounts/${params.account_id}/pages/projects/${params.project_name}/deployments`,
    queryParams,
  );
}

async function fetchDeploymentDetail(
  ctx: ToolContext<CloudflareClient>,
  params: BuildPipelineInvestigationParams,
  deploymentId: string,
): Promise<CloudflareResponse<DeploymentDetail>> {
  return ctx.provider.get<DeploymentDetail>(
    `/accounts/${params.account_id}/pages/projects/${params.project_name}/deployments/${deploymentId}`,
  );
}

async function fetchBuildLogs(
  ctx: ToolContext<CloudflareClient>,
  params: BuildPipelineInvestigationParams,
  buildUuid: string,
): Promise<CloudflareResponse<{ total: number; end: boolean; data: BuildLogEntry[] }>> {
  return ctx.provider.get<{ total: number; end: boolean; data: BuildLogEntry[] }>(
    `/accounts/${params.account_id}/builds/builds/${buildUuid}/logs`,
  );
}

async function fetchProjectConfig(
  ctx: ToolContext<CloudflareClient>,
  params: BuildPipelineInvestigationParams,
): Promise<CloudflareResponse<PagesProjectRaw>> {
  return ctx.provider.get<PagesProjectRaw>(
    `/accounts/${params.account_id}/pages/projects/${params.project_name}`,
  );
}

// ─── Transform helpers ───────────────────────────────────────────

function deriveFailedStageName(deployment: Deployment): string {
  const failedStage = deployment.stages?.find((s) => s.status === "failure");
  if (failedStage) return failedStage.name;
  if (deployment.latest_stage?.status === "failure") return deployment.latest_stage.name;
  return "unknown";
}

function extractLatestFailedDeployment(detail: DeploymentDetail): LatestFailedDeployment {
  return {
    id: detail.id,
    short_id: detail.short_id,
    created_on: detail.created_on,
    environment: detail.environment,
    url: detail.url,
    commitHash: detail.deployment_trigger?.metadata?.commit_hash ?? "",
    commitMessage: detail.deployment_trigger?.metadata?.commit_message ?? "",
    branch: detail.deployment_trigger?.metadata?.branch ?? "",
    stages: detail.stages ?? [],
    buildCommand: detail.build_config?.build_command ?? "",
    destinationDir: detail.build_config?.destination_dir ?? "",
    envVarKeys: Object.keys(detail.env_vars ?? {}),
  };
}

function extractErrorLogs(logs: BuildLogEntry[]): BuildLogEntry[] {
  return logs
    .filter(
      (l) =>
        l.severity === "error" ||
        /error|failed|unauthorized|expired|token/i.test(l.message),
    )
    .sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime())
    .slice(0, 20);
}

function extractProjectConfig(
  raw: CloudflareResponse<PagesProjectRaw> | null,
): ProjectConfig | null {
  if (!raw?.result) return null;
  const r = raw.result;
  return {
    name: r.name ?? "",
    buildCommand: r.build_config?.build_command ?? "",
    destinationDir: r.build_config?.destination_dir ?? "",
    rootDir: r.build_config?.root_dir ?? "",
    envVarKeys: Object.keys(r.deployment_configs?.production?.env_vars ?? {}),
    compatibilityDate: r.deployment_configs?.production?.compatibility_date ?? "",
    productionBranch: r.source?.config?.production_branch ?? "",
  };
}

function computePatternAnalysis(failedDeployments: Deployment[]): PatternAnalysis {
  const consecutiveFailureCount = failedDeployments.length;
  const failedStageNames = [
    ...new Set(
      failedDeployments.flatMap((d) =>
        (d.stages ?? []).filter((s) => s.status === "failure").map((s) => s.name),
      ),
    ),
  ];
  const commitHashes = failedDeployments.map(
    (d) => d.deployment_trigger?.metadata?.commit_hash ?? "",
  );
  const isMultipleCommits = new Set(commitHashes).size > 1;
  const timestamps = failedDeployments.map((d) => d.created_on);
  return { consecutiveFailureCount, failedStageNames, isMultipleCommits, timestamps };
}

function computeConfigComparison(
  errorLogs: BuildLogEntry[],
  projectConfig: ProjectConfig | null,
  latestFailed: LatestFailedDeployment,
): ConfigComparison {
  const tokenExpired = errorLogs.some((l) => /token|expired|unauthorized|401/i.test(l.message));
  const missingEnvVarsRaw = errorLogs.flatMap((l) => {
    const matches = l.message.match(/\$([A-Z_][A-Z0-9_]*)/g) ?? [];
    return matches.map((m) => m.slice(1));
  });
  const missingEnvVars = [...new Set(missingEnvVarsRaw)].filter(
    (v) => projectConfig !== null && !projectConfig.envVarKeys.includes(v),
  );
  const configDrift =
    projectConfig !== null && latestFailed.buildCommand !== projectConfig.buildCommand;
  const failedStageNames = latestFailed.stages
    .filter((s) => s.status === "failure")
    .map((s) => s.name);
  return { tokenExpired, missingEnvVars, configDrift, failedStageNames };
}

function computeDiagnosis(
  patternAnalysis: PatternAnalysis,
  configComparison: ConfigComparison,
  latestFailed: LatestFailedDeployment,
  projectConfig: ProjectConfig | null,
  accountId: string,
): Diagnosis {
  if (configComparison.tokenExpired) {
    return {
      type: "TOKEN_EXPIRY",
      classification: "SYSTEMIC",
      fix: `Rotate the build token or API credential referenced in the build logs. Check /accounts/${accountId}/builds/tokens for expiring tokens.`,
    };
  }
  if (configComparison.missingEnvVars.length > 0) {
    return {
      type: "MISSING_ENV_VAR",
      classification: "SYSTEMIC",
      fix: `Add missing environment variable(s) to the Pages project production configuration: ${configComparison.missingEnvVars.join(", ")}`,
    };
  }
  if (configComparison.configDrift) {
    return {
      type: "CONFIG_DRIFT",
      classification: "SYSTEMIC",
      fix: `Revert build_command in the failing deployment to match project configuration: "${projectConfig?.buildCommand ?? ""}"`,
    };
  }
  if (!patternAnalysis.isMultipleCommits && patternAnalysis.consecutiveFailureCount === 1) {
    return {
      type: "PER_COMMIT",
      classification: "PER_COMMIT",
      fix: `Investigate the change introduced in commit ${latestFailed.commitHash}: "${latestFailed.commitMessage}"`,
    };
  }
  return {
    type: "SYSTEMIC_UNKNOWN",
    classification: "SYSTEMIC",
    fix: `Review build logs for recurring error pattern. Failed stage(s): ${configComparison.failedStageNames.join(", ")}. ${patternAnalysis.consecutiveFailureCount} consecutive failures across multiple commits.`,
  };
}

// ─── Output helpers ───────────────────────────────────────────────

function buildTimelineRows(deployments: Deployment[]): Record<string, string>[] {
  return deployments.map((d) => ({
    "Build ID": d.short_id ?? d.id,
    "Environment": d.environment,
    "Branch": d.deployment_trigger?.metadata?.branch ?? "",
    "Commit": (d.deployment_trigger?.metadata?.commit_hash ?? "").slice(0, 8),
    "Failed Stage": deriveFailedStageName(d),
    "Timestamp": d.created_on,
  }));
}

function formatPatternSection(pa: PatternAnalysis): string {
  return [
    "## Failure Pattern Analysis",
    `Consecutive Failures: ${pa.consecutiveFailureCount}`,
    `Failed Stages: ${pa.failedStageNames.join(", ") || "unknown"}`,
    `Multiple Commits Affected: ${pa.isMultipleCommits ? "Yes" : "No"}`,
  ].join("\n");
}

function formatLogsSection(logs: BuildLogEntry[], logsDegraded: boolean): string {
  if (logsDegraded) {
    return "## Latest Failed Build Logs (Errors Only)\n(Build logs unavailable)";
  }
  if (logs.length === 0) {
    return "## Latest Failed Build Logs (Errors Only)\n(No error-level log entries found)";
  }
  const lines = logs.map((l) => `- [${l.timestamp}] ${l.message}`);
  return `## Latest Failed Build Logs (Errors Only)\n${lines.join("\n")}`;
}

function formatDiagnosisSection(diagnosis: Diagnosis): string {
  return [
    "## Diagnosis & Recommendation",
    `Failure Type: ${diagnosis.type}`,
    `Classification: ${diagnosis.classification}`,
    `Fix: ${diagnosis.fix}`,
  ].join("\n");
}

// ─── Handler ─────────────────────────────────────────────────────

export const buildPipelineInvestigationHandler = async (
  rawParams: BuildPipelineInvestigationParams,
  ctx: ToolContext<CloudflareClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as BuildPipelineInvestigationParams;

  // ── Step 1: Fetch c1 + c4 in parallel ──────────────────────
  const [r1, r4] = await Promise.allSettled([
    fetchDeployments(ctx, params),
    fetchProjectConfig(ctx, params),
  ]);

  if (r1.status === "rejected") throw r1.reason as Error;
  const deploymentsResponse = r1.value;

  const degraded: string[] = [];
  const projectConfigRaw = r4.status === "fulfilled" ? r4.value : null;
  if (r4.status === "rejected") degraded.push("ProjectConfig");

  // ── t1: Filter failed deployments ──────────────────────────
  const allDeployments = deploymentsResponse.result ?? [];
  const failedDeployments = allDeployments
    .filter(
      (d) =>
        d.latest_stage?.status === "failure" ||
        d.stages?.some((s) => s.status === "failure"),
    )
    .sort((a, b) => new Date(b.created_on).getTime() - new Date(a.created_on).getTime());

  if (failedDeployments.length === 0) throw noDataError("Build", `project ${params.project_name}`);

  // ── Step 2: Fetch c2 (depends on c1/t1) ────────────────────
  const deploymentDetailResponse = await fetchDeploymentDetail(
    ctx,
    params,
    failedDeployments[0]!.id,
  );

  // ── Step 3: Fetch c3 (enrichment, depends on c2) ───────────
  const [r3] = await Promise.allSettled([
    fetchBuildLogs(ctx, params, deploymentDetailResponse.result.id),
  ]);
  const buildLogsRaw = r3.status === "fulfilled"
    ? r3.value
    : { result: { total: 0, end: true, data: [] as BuildLogEntry[] }, success: false };
  const logsDegraded = r3.status === "rejected";
  if (logsDegraded) degraded.push("BuildLogs");

  // ── t2–t4: Extract ─────────────────────────────────────────
  const latestFailedDeployment = extractLatestFailedDeployment(deploymentDetailResponse.result);
  const errorLogs = extractErrorLogs(buildLogsRaw.result?.data ?? []);
  const projectConfig = extractProjectConfig(projectConfigRaw);

  // ── t5–t7: Compute ─────────────────────────────────────────
  const patternAnalysis = computePatternAnalysis(failedDeployments);
  const configComparison = computeConfigComparison(errorLogs, projectConfig, latestFailedDeployment);
  const diagnosis = computeDiagnosis(
    patternAnalysis,
    configComparison,
    latestFailedDeployment,
    projectConfig,
    params.account_id,
  );

  // ── Step 3: Format output ───────────────────────────────────
  const maxResults = getMaxResults("concise");
  const total = failedDeployments.length;
  const shownDeployments = failedDeployments.slice(0, maxResults);

  const headers = ["Build ID", "Environment", "Branch", "Commit", "Failed Stage", "Timestamp"];
  const timelineRows = buildTimelineRows(shownDeployments);
  const csv = formatCSV(headers, timelineRows);

  const contextLine = `Analyzing ${patternAnalysis.consecutiveFailureCount} consecutive build failure(s) for Pages project '${params.project_name}' — classification: ${diagnosis.classification}`;

  const content = [
    contextLine,
    "",
    `## Build Failure Timeline`,
    csv,
    "",
    formatPatternSection(patternAnalysis),
    "",
    formatLogsSection(errorLogs, logsDegraded),
    "",
    formatDiagnosisSection(diagnosis),
  ].join("\n");

  const budget = getTokenBudget("concise");
  const { content: trimmed, pagination } = enforceTokenBudget(
    content, budget, total, shownDeployments.length, 0,
  );

  // ── Step 4: Hints ───────────────────────────────────────────
  const hints: string[] = [
    "Build stage status values: 'success', 'failure', 'skipped', 'idle', 'active'.",
    "Consecutive identical failure stages across different commits indicate systemic issues (token expiry, missing env var, broken dependency).",
    "Per-commit failures typically show unique error messages or fail at the application build stage rather than infrastructure stages.",
    `Cloudflare Pages build tokens can be listed at /accounts/${params.account_id}/builds/tokens — check for recently rotated or expiring tokens.`,
  ];

  if (patternAnalysis.consecutiveFailureCount >= 3) {
    hints.push(
      `${patternAnalysis.consecutiveFailureCount} consecutive failures detected — high probability of systemic issue, not per-commit regression.`,
    );
  }
  if (configComparison.tokenExpired) {
    hints.push(
      "Build logs indicate token expiry or unauthorized access — rotate the affected credential immediately.",
    );
  }
  if (configComparison.missingEnvVars.length > 0) {
    hints.push(
      `Missing environment variable(s) referenced in build logs: ${configComparison.missingEnvVars.join(", ")}. Add them to the Pages project production configuration.`,
    );
  }
  if (configComparison.configDrift) {
    hints.push(
      "Build command in the latest failed deployment differs from current project configuration — possible config drift introduced by a manual override.",
    );
  }
  if (diagnosis.type === "PER_COMMIT") {
    hints.push(
      `Failure appears isolated to commit ${latestFailedDeployment.commitHash} — review the code change in '${latestFailedDeployment.commitMessage}' rather than investigating infrastructure.`,
    );
  }
  if (degraded.length > 0) {
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable`);
  }

  return { content: trimmed, hints, pagination };
};

// Suppress unused import warning
void BuildPipelineInvestigationInput;
