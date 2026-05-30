import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { VercelClient } from "../../adapter/client.js";
import { DeploymentActionDebuggerInput } from "./schema.js";
import type {
  DeploymentActionDebuggerParams,
  DeploymentAction,
  DeploymentActionsResponse,
  DeploymentResponse,
} from "./types.js";
import { formatCSV } from "../../adapter/vercel-output.js";
import { enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/vercel-output.js";
import { noDataError, validateRequiredString, isVercelFeatureError, featureNotAvailableResult } from "../../adapter/vercel-errors.js";

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchDeploymentActions(
  ctx: ToolContext<VercelClient>,
  params: DeploymentActionDebuggerParams,
): Promise<DeploymentActionsResponse> {
  const queryParams: Record<string, string> = {};
  if (params.team_id) queryParams["teamId"] = params.team_id;
  queryParams["limit"] = String(params.limit ?? 20);
  return ctx.provider.get<DeploymentActionsResponse>(
    `/v1/installations/${params.integration_configuration_id}/deployment-actions`,
    queryParams,
  );
}

async function fetchDeployment(
  ctx: ToolContext<VercelClient>,
  params: DeploymentActionDebuggerParams,
  deploymentId: string,
): Promise<DeploymentResponse> {
  const queryParams: Record<string, string> = {};
  if (params.team_id) queryParams["teamId"] = params.team_id;
  return ctx.provider.get<DeploymentResponse>(
    `/v13/deployments/${deploymentId}`,
    queryParams,
  );
}

// ─── Compute / Derive helpers ────────────────────────────────────

function computeVerdict(state: string): string {
  if (state === "READY") return "VENDOR_FAULT";
  if (state === "ERROR" || state === "CANCELED") return "VERCEL_FAULT";
  return "INDETERMINATE";
}

function buildDeploymentKV(deployment: DeploymentResponse): string {
  return [
    `ID: ${deployment.id}`,
    `URL: ${deployment.url}`,
    `State: ${deployment.state}`,
    `Project ID: ${deployment.projectId}`,
    `Target: ${deployment.target}`,
    `Commit Ref: ${deployment.meta?.githubCommitRef ?? ""}`,
    `Commit SHA: ${deployment.meta?.githubCommitSha ?? ""}`,
    `Repo: ${deployment.meta?.githubRepo ?? ""}`,
    `Error: ${deployment.errorMessage ?? "none"}`,
  ].join("\n");
}

function buildDynamicHints(
  verdict: string,
  deployment: DeploymentResponse,
  failedActions: DeploymentAction[],
): string[] {
  const hints: string[] = [];
  if (verdict === "VENDOR_FAULT") {
    const firstError = failedActions[0]?.error ?? "unknown";
    hints.push(
      `Vercel deployment reached READY state — the resource action failure is the integration provider's responsibility. Inspect the webhook handler logs and resource provisioning logic for errors. Error recorded: ${firstError}`,
    );
  } else if (verdict === "VERCEL_FAULT") {
    hints.push(
      `Vercel deployment failed (state: ${deployment.state}) — the resource action could not complete because the underlying deployment did not succeed. Escalate to Vercel support with deployment ID ${deployment.id}. Error: ${deployment.errorMessage ?? "unknown"}`,
    );
  } else {
    hints.push(
      `Deployment is still in progress or in an unexpected state (${deployment.state}). Wait for the deployment to reach a terminal state (READY or ERROR) and retry this tool.`,
    );
  }
  if (failedActions.length === 0) {
    hints.push(
      "No failed deployment actions were found for this installation. All recorded actions may have succeeded, or the failure event was not recorded. Verify the integration_configuration_id is correct.",
    );
  }
  return hints;
}

// ─── Handler ─────────────────────────────────────────────────────

const STATIC_HINTS = [
  "Accountability logic: deployment state READY = VENDOR_FAULT (Vercel fulfilled the deployment, resource action failure is on the integration provider); deployment state ERROR or CANCELED = VERCEL_FAULT (the underlying deployment did not succeed, Vercel is responsible)",
  "Deployment states: READY=successful, ERROR=build or deploy failed, CANCELED=deployment was canceled, QUEUED=not yet started, BUILDING=build in progress",
  "Resource action failures paired with a READY deployment indicate a bug in the integration webhook handler or resource provisioning logic on the vendor side",
];

export const deploymentActionDebuggerHandler = async (rawParams: Record<string, unknown>, ctx: ToolContext<VercelClient>): Promise<ToolResult> => {
  const params = rawParams as unknown as DeploymentActionDebuggerParams;
  validateRequiredString(params.integration_configuration_id, "integration_configuration_id");

  // ── Step 1: Fetch deployment actions (c1 — CRITICAL) ──────────
  let actionsResp: DeploymentActionsResponse;
  try {
    actionsResp = await fetchDeploymentActions(ctx, params);
  } catch (err) {
    const featureMsg = isVercelFeatureError(err);
    if (featureMsg) return featureNotAvailableResult("Deployment Action Debugger", featureMsg);
    throw err;
  }
  if (!actionsResp || !Array.isArray(actionsResp.actions)) {
    return featureNotAvailableResult("Deployment Action Debugger", `No deployment actions found for installation ${params.integration_configuration_id}. Verify the integration configuration ID is correct and has recorded deployment actions.`);
  }
  const allActions = actionsResp.actions;
  const totalActionsInspected = allActions.length;

  // t1: Filter to failed actions (fallback to all if none failed), sort DESC
  const failedFilter = allActions.filter((a) => a.status === "failed");
  const actionsToInspect = failedFilter.length > 0 ? failedFilter : allActions;
  const sortedActions = [...actionsToInspect].sort(
    (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
  );

  const resolvedDeploymentId =
    params.deployment_id ??
    allActions.find((a) => a.status === "failed")?.deploymentId ??
    allActions[0]?.deploymentId;

  const budget = getTokenBudget("concise", ctx.env);
  const maxResults = getMaxResults("concise");

  // Edge case: no deploymentId available (empty actions, no explicit deployment_id)
  if (!resolvedDeploymentId) {
    const noActionsHint =
      "No failed deployment actions were found for this installation. All recorded actions may have succeeded, or the failure event was not recorded. Verify the integration_configuration_id is correct.";
    const contextLine = `Inspected 0 deployment action(s) for installation ${params.integration_configuration_id} — Verdict: N/A`;
    const content = `${contextLine}\n\nNo deployment actions recorded for this installation.`;
    const { content: trimmed, pagination } = enforceTokenBudget(content, budget, 0, 0, 0);
    return { content: trimmed, hints: [...STATIC_HINTS, noActionsHint], pagination };
  }

  // ── Step 2: Fetch deployment (c2 — CRITICAL, sequential after c1) ─
  const deployment = await fetchDeployment(ctx, params, resolvedDeploymentId);

  // t2: deployment state extracted from c2 response (DeploymentResponse)
  // t3: Compute accountability verdict
  const verdict = computeVerdict(deployment.state);

  // ── Step 3: Format output ──────────────────────────────────────
  const total = sortedActions.length;
  const shown = sortedActions.slice(0, maxResults);

  const contextLine = `Inspected ${totalActionsInspected} deployment action(s) for installation ${params.integration_configuration_id} — Verdict: ${verdict}`;

  const headers = ["Action", "Resource ID", "Status", "Error", "Created At"];
  const rows: Record<string, string>[] = shown.map((a) => ({
    "Action": a.action,
    "Resource ID": a.resourceId,
    "Status": a.status,
    "Error": a.error ?? "",
    "Created At": a.createdAt,
  }));
  const tableContent = total > 0 ? formatCSV(headers, rows) : "No deployment actions to display.";

  const content = [
    contextLine,
    "",
    "## Accountability Verdict",
    `Verdict: ${verdict}`,
    "",
    "## Deployment State",
    buildDeploymentKV(deployment),
    "",
    "## Failed Deployment Actions",
    tableContent,
  ].join("\n");

  const { content: trimmed, pagination } = enforceTokenBudget(
    content, budget, total, shown.length, 0,
  );

  // ── Step 4: Hints ──────────────────────────────────────────────
  const hints: string[] = [
    ...STATIC_HINTS,
    ...buildDynamicHints(verdict, deployment, failedFilter),
  ];

  return { content: trimmed, hints, pagination };
};

void DeploymentActionDebuggerInput;
