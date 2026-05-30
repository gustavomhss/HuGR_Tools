import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { VercelClient } from "../../adapter/client.js";
import { BrokenEnvRecoveryCheckInput } from "./schema.js";
import type { BrokenEnvRecoveryCheckParams } from "./types.js";
import type {
  EnvVarItem,
  EnvVarsResponse,
  ProjectResponse,
  DeploymentsListResponse,
  DeploymentDetail,
  EnvVarPresence,
  ProjectState,
  DeploymentDiagnosis,
  RecoveryReport,
} from "./types.js";
import { formatCSV } from "../../adapter/vercel-output.js";
import { enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/vercel-output.js";
import { noDataError, validateRequiredString } from "../../adapter/vercel-errors.js";

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchEnvVars(
  ctx: ToolContext<VercelClient>,
  params: { project_id_or_name: string; team_id?: string },
): Promise<EnvVarsResponse> {
  const queryParams: Record<string, string> = {};
  if (params.team_id) queryParams["teamId"] = params.team_id;
  return ctx.provider.get<EnvVarsResponse>(
    `/v9/projects/${params.project_id_or_name}/env`,
    queryParams,
  );
}

async function fetchProject(
  ctx: ToolContext<VercelClient>,
  params: { project_id_or_name: string; team_id?: string },
): Promise<ProjectResponse> {
  const queryParams: Record<string, string> = {};
  if (params.team_id) queryParams["teamId"] = params.team_id;
  return ctx.provider.get<ProjectResponse>(
    `/v1/projects/${params.project_id_or_name}`,
    queryParams,
  );
}

async function fetchLatestDeployment(
  ctx: ToolContext<VercelClient>,
  params: { projectId: string; target: string; team_id?: string },
): Promise<DeploymentsListResponse> {
  const queryParams: Record<string, string> = {
    projectId: params.projectId,
    target: params.target,
    limit: "1",
  };
  if (params.team_id) queryParams["teamId"] = params.team_id;
  return ctx.provider.get<DeploymentsListResponse>("/v6/deployments", queryParams);
}

async function fetchDeploymentDetail(
  ctx: ToolContext<VercelClient>,
  params: { deploymentId: string; team_id?: string },
): Promise<DeploymentDetail | null> {
  const queryParams: Record<string, string> = {};
  if (params.team_id) queryParams["teamId"] = params.team_id;
  try {
    return await ctx.provider.get<DeploymentDetail>(
      `/v13/deployments/${params.deploymentId}`,
      queryParams,
    );
  } catch {
    return null;
  }
}

// ─── Transform helpers ───────────────────────────────────────────

function deriveEnvVarPresence(envs: EnvVarItem[], target: string, envVarKey: string): EnvVarPresence {
  const targetEnvs = envs.filter((e) => e.target.includes(target));
  const matchedEnvVar = targetEnvs.find((e) => e.key === envVarKey) ?? null;
  return {
    envVarPresent: matchedEnvVar !== null,
    matchedEnvVar,
    allProductionEnvVarKeys: targetEnvs.map((e) => e.key),
    envVarType: matchedEnvVar?.type ?? null,
  };
}

function deriveProjectState(project: ProjectResponse): ProjectState {
  return {
    projectId: project.id,
    projectName: project.name,
    framework: project.framework ?? "Unknown",
    projectLive: project.live ?? true,
    updatedAt: project.updatedAt,
  };
}

function deriveDeploymentDiagnosis(
  deploymentsList: DeploymentsListResponse | null,
  detail: DeploymentDetail | null,
): DeploymentDiagnosis {
  const deployments = deploymentsList?.deployments ?? [];
  if (deployments.length === 0) {
    return {
      deploymentAvailable: false,
      deploymentState: "UNKNOWN",
      deploymentUrl: null,
      deploymentCreatedAt: null,
      gitBranch: null,
      gitSha: null,
      autoRedeployEligible: false,
    };
  }
  const latest = deployments[0]!;
  const state = detail?.state ?? latest.state;
  const url = detail?.url ?? latest.url;
  const createdAt = detail?.createdAt ?? latest.createdAt;
  const gitBranch = detail?.gitSource?.ref ?? null;
  const gitSha = detail?.gitSource?.sha?.substring(0, 7) ?? null;
  return {
    deploymentAvailable: true,
    deploymentState: state,
    deploymentUrl: url,
    deploymentCreatedAt: createdAt,
    gitBranch,
    gitSha,
    autoRedeployEligible: ["READY", "ERROR", "CANCELED"].includes(state),
  };
}

function computeRecoveryReport(
  envPresence: EnvVarPresence,
  projectState: ProjectState,
  deployDiagnosis: DeploymentDiagnosis,
  params: BrokenEnvRecoveryCheckParams,
): RecoveryReport {
  const actionItems: string[] = [];
  if (!envPresence.envVarPresent) {
    actionItems.push(
      `ADD env var: Set ${params.env_var_key} in the ${params.target} environment via Vercel Dashboard > Settings > Environment Variables`,
    );
  }
  if (envPresence.envVarPresent && envPresence.envVarType === "secret") {
    actionItems.push(
      "VERIFY secret value: Env var exists but is vault-sourced — confirm the referenced secret exists and has a non-empty value (API cannot expose secret values)",
    );
  }
  if (!projectState.projectLive) {
    actionItems.push(
      "UNPAUSE project: Project is currently paused — unpause it before triggering a redeploy",
    );
  }
  if (deployDiagnosis.autoRedeployEligible) {
    actionItems.push(
      `REDEPLOY: Trigger a new deployment to apply env var changes — latest deployment (${deployDiagnosis.deploymentState}) is in a terminal state`,
    );
  }
  if (deployDiagnosis.deploymentState === "BUILDING" || deployDiagnosis.deploymentState === "QUEUED") {
    actionItems.push(
      `WAIT: A deployment is currently in progress (${deployDiagnosis.deploymentState}) — wait for it to complete before evaluating`,
    );
  }
  const diagnosisSeverity = !envPresence.envVarPresent
    ? "CRITICAL"
    : !projectState.projectLive
      ? "HIGH"
      : "MEDIUM";
  return {
    envVarPresent: envPresence.envVarPresent,
    envVarType: envPresence.envVarType,
    projectLive: projectState.projectLive,
    deploymentState: deployDiagnosis.deploymentState,
    autoRedeployEligible: deployDiagnosis.autoRedeployEligible,
    actionItems,
    diagnosisSeverity,
    actionCount: actionItems.length,
  };
}

// ─── Handler ─────────────────────────────────────────────────────

export const brokenEnvRecoveryCheckHandler = async (rawParams: Record<string, unknown>, ctx: ToolContext<VercelClient>): Promise<ToolResult> => {
  const params = rawParams as unknown as BrokenEnvRecoveryCheckParams;
  validateRequiredString(params.project_id_or_name, "project_id_or_name");
  validateRequiredString(params.env_var_key, "env_var_key");
  const target = params.target ?? "production";

  // ── Step 1: Fetch c1 + c2 in parallel (both CRITICAL) ──────
  const [r1, r2] = await Promise.allSettled([
    fetchEnvVars(ctx, params),
    fetchProject(ctx, params),
  ]);

  if (r1.status === "rejected") throw r1.reason as Error;
  if (r2.status === "rejected") throw r2.reason as Error;

  const envVarsResponse = r1.value;
  const project = r2.value;

  const envs = envVarsResponse.envs ?? [];
  if (envs.length === 0 && !envVarsResponse.envs) {
    throw noDataError("EnvironmentVariable", `project ${params.project_id_or_name}`);
  }

  // ── Step 2: Fetch c3 (depends on c2 for projectId) ─────────
  let deploymentsList: DeploymentsListResponse | null = null;
  let deploymentDetail: DeploymentDetail | null = null;
  const degraded: string[] = [];

  try {
    deploymentsList = await fetchLatestDeployment(ctx, {
      projectId: project.id,
      target,
      team_id: params.team_id,
    });
    const firstDeployment = deploymentsList.deployments?.[0];
    if (firstDeployment) {
      deploymentDetail = await fetchDeploymentDetail(ctx, {
        deploymentId: firstDeployment.uid,
        team_id: params.team_id,
      });
    }
  } catch {
    degraded.push("Deployment");
    deploymentsList = { deployments: [] };
  }

  // ── Step 3: Transform ───────────────────────────────────────
  const envPresence = deriveEnvVarPresence(envs, target, params.env_var_key);
  const projectState = deriveProjectState(project);
  const deployDiagnosis = deriveDeploymentDiagnosis(deploymentsList, deploymentDetail);
  const recovery = computeRecoveryReport(envPresence, projectState, deployDiagnosis, { ...params, target });

  // ── Step 4: Format output ───────────────────────────────────
  const budget = getTokenBudget("concise", ctx.env);
  const maxResults = getMaxResults("concise");

  const contextLine = `Diagnosing broken env var '${params.env_var_key}' in project '${params.project_id_or_name}' (target: ${target})`;

  const envSection = [
    "## Environment Variable Status",
    `Key: ${params.env_var_key}`,
    `Present in ${target}: ${envPresence.envVarPresent ? "YES" : "MISSING"}`,
    `Type: ${envPresence.envVarType ?? "N/A"}`,
    `All ${target} env var keys: ${envPresence.allProductionEnvVarKeys.length > 0 ? envPresence.allProductionEnvVarKeys.join(", ") : "(none)"}`,
  ].join("\n");

  const projectSection = [
    "## Project State",
    `Project ID: ${projectState.projectId}`,
    `Name: ${projectState.projectName}`,
    `Framework: ${projectState.framework}`,
    `Live: ${projectState.projectLive ? "YES" : "PAUSED"}`,
  ].join("\n");

  const deployHeaders = ["Field", "Value"];
  const deployRows: Record<string, string>[] = [
    { "Field": "Available", "Value": deployDiagnosis.deploymentAvailable ? "YES" : "NO" },
    { "Field": "State", "Value": deployDiagnosis.deploymentState },
    { "Field": "URL", "Value": deployDiagnosis.deploymentUrl ?? "N/A" },
    { "Field": "Git Branch", "Value": deployDiagnosis.gitBranch ?? "N/A" },
    { "Field": "Git SHA", "Value": deployDiagnosis.gitSha ?? "N/A" },
    { "Field": "Auto-Redeploy Eligible", "Value": deployDiagnosis.autoRedeployEligible ? "YES" : "NO" },
  ];
  const deploySection = `## Latest Production Deployment\n${formatCSV(deployHeaders, deployRows)}`;

  const actionList = recovery.actionItems.length > 0
    ? recovery.actionItems.map((item, i) => `${i + 1}. ${item}`).join("\n")
    : "No immediate action required.";
  const recoverySection = [
    "## Recovery Action Plan",
    `Severity: ${recovery.diagnosisSeverity}`,
    `Action Count: ${recovery.actionCount}`,
    "",
    actionList,
  ].join("\n");

  const content = [contextLine, "", envSection, "", projectSection, "", deploySection, "", recoverySection].join("\n");

  const total = recovery.actionCount + 4; // sections as proxy
  const shown = Math.min(maxResults, total);
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, total, shown, 0);

  // ── Step 5: Hints ───────────────────────────────────────────
  const hints: string[] = [
    "Env var type 'secret' means the value is vault-sourced and encrypted at rest — the API confirms the key exists but cannot expose the actual secret value (known limitation: EXTERNAL_DEPENDENCY).",
    "Env var targets: 'production', 'preview', 'development'. A var missing the 'production' target will not be injected into production deployments even if it exists in other environments.",
    "After adding or modifying an env var, a new deployment must be triggered — the change is NOT applied retroactively to already-running deployments.",
    "Deployment states: BUILDING=in progress, QUEUED=pending start, READY=live, ERROR=failed, CANCELED=aborted.",
  ];

  if (!envPresence.envVarPresent) {
    hints.push(`Env var '${params.env_var_key}' is NOT found in the ${target} environment — this is the likely root cause of the production issue. Add it immediately and redeploy.`);
  }
  if (envPresence.envVarPresent && envPresence.envVarType === "secret") {
    hints.push(`Env var '${params.env_var_key}' exists as a secret reference. The API cannot verify the referenced secret value — manually confirm the vault secret is present and non-empty.`);
  }
  if (!projectState.projectLive) {
    hints.push("Project is currently PAUSED. No deployments will serve traffic. Unpause the project before triggering a redeploy.");
  }
  if (envPresence.envVarPresent && deployDiagnosis.deploymentState === "READY") {
    hints.push(`Env var '${params.env_var_key}' exists and latest deployment is READY. Check if the env var was added after the last deployment — if so, a new redeploy is needed to pick it up.`);
  }
  if (deployDiagnosis.deploymentState === "ERROR") {
    hints.push("Latest deployment is in ERROR state. Fix the env var issue first, then redeploy — the error may itself be caused by the missing or misconfigured env var.");
  }
  if (degraded.length > 0) {
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable`);
  }

  return { content: trimmed, hints, pagination };
};

void BrokenEnvRecoveryCheckInput;
