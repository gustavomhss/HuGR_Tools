import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { VercelClient } from "../../adapter/client.js";
import { PreviewAliasStatusInput } from "./schema.js";
import type {
  PreviewAliasStatusParams,
  DeploymentListItem,
  DeploymentListResponse,
  DeploymentDetailResponse,
  AliasItem,
  AliasListResponse,
  AliasDetail,
  DeploymentInfo,
  AssignedAlias,
  AliasAvailability,
} from "./types.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/vercel-output.js";
import { noDataError, validateRequiredString } from "../../adapter/vercel-errors.js";

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchDeployments(
  ctx: ToolContext<VercelClient>,
  params: PreviewAliasStatusParams,
): Promise<DeploymentListResponse> {
  const queryParams: Record<string, string> = {
    projectId: params.project_id,
    "meta.githubCommitRef": params.branch,
    limit: String(params.limit ?? 10),
  };
  if (params.team_id) queryParams["teamId"] = params.team_id;
  return ctx.provider.get<DeploymentListResponse>("/v6/deployments", queryParams);
}

async function fetchDeploymentDetail(
  ctx: ToolContext<VercelClient>,
  uid: string,
  teamId?: string,
): Promise<DeploymentDetailResponse> {
  const queryParams: Record<string, string> = {};
  if (teamId) queryParams["teamId"] = teamId;
  return ctx.provider.get<DeploymentDetailResponse>(`/v13/deployments/${uid}`, queryParams);
}

async function fetchDeploymentAliases(
  ctx: ToolContext<VercelClient>,
  id: string,
  teamId?: string,
): Promise<AliasListResponse> {
  const queryParams: Record<string, string> = {};
  if (teamId) queryParams["teamId"] = teamId;
  try {
    return await ctx.provider.get<AliasListResponse>(`/v2/deployments/${id}/aliases`, queryParams);
  } catch (err) {
    const e = err as Record<string, unknown>;
    const code = Number(e["status"] ?? e["statusCode"] ?? 0);
    if (code === 404 || String(e["message"] ?? "").includes("404")) return { aliases: [] };
    throw err;
  }
}

async function fetchAliasDetail(
  ctx: ToolContext<VercelClient>,
  idOrAlias: string,
  teamId?: string,
): Promise<AliasDetail | null> {
  const queryParams: Record<string, string> = {};
  if (teamId) queryParams["teamId"] = teamId;
  try {
    return await ctx.provider.get<AliasDetail>(`/v4/aliases/${idOrAlias}`, queryParams);
  } catch (err) {
    const e = err as Record<string, unknown>;
    const code = Number(e["status"] ?? e["statusCode"] ?? 0);
    if (code === 404 || String(e["message"] ?? "").includes("404")) return null;
    throw err;
  }
}

// ─── Derive / compute helpers ────────────────────────────────────

function deriveBranchDeployment(
  deploys: DeploymentListItem[],
  branch: string,
): DeploymentListItem {
  if (deploys.length === 0) throw noDataError("Deployment", `branch ${branch}`);
  const sorted = [...deploys].sort((a, b) => b.createdAt - a.createdAt);
  return (
    sorted.find((d) => d.state === "READY" && d.meta.githubCommitRef === branch) ?? sorted[0]!
  );
}

function extractDeploymentInfo(response: DeploymentDetailResponse): DeploymentInfo {
  // Guard against missing meta object (deployments without git metadata)
  const meta = response.meta ?? {} as Record<string, unknown>;
  return {
    id: response.uid,
    url: response.url,
    state: response.state,
    createdAt: new Date(response.createdAt).toISOString(),
    readyAt: response.readyAt ? new Date(response.readyAt).toISOString() : null,
    branch: meta.githubCommitRef ?? "",
    commitSha: (meta.githubCommitSha ?? "").slice(0, 7) || "unknown",
    commitMessage: meta.githubCommitMessage ?? "",
    commitAuthor: meta.githubCommitAuthorName ?? null,
    target: response.target ?? "preview",
    aliasAssigned: response.aliasAssigned ?? false,
  };
}

function extractAssignedAliases(aliases: AliasItem[]): AssignedAlias[] {
  return aliases.map((item) => ({
    alias: item.alias,
    deploymentId: item.deploymentId,
    createdAt: new Date(item.createdAt).toISOString(),
  }));
}

function computeAliasAvailability(
  aliasDetail: AliasDetail | null,
  desiredAlias: string,
  deploymentId: string,
): AliasAvailability {
  if (!aliasDetail) return { status: "UNASSIGNED", desiredAlias };
  if (aliasDetail.deploymentId === deploymentId) {
    return { status: "ALREADY_ASSIGNED_TO_THIS_DEPLOYMENT", desiredAlias };
  }
  return {
    status: "OCCUPIED_BY_OTHER_DEPLOYMENT",
    desiredAlias,
    currentDeploymentId: aliasDetail.deploymentId,
  };
}

// ─── Format helpers ──────────────────────────────────────────────

function buildDeploymentKV(info: DeploymentInfo): string {
  const lines = [
    `ID: ${info.id}`,
    `URL: ${info.url}`,
    `State: ${info.state}`,
    `Branch: ${info.branch}`,
    `Commit: ${info.commitSha} — ${info.commitMessage}`,
    info.commitAuthor ? `Author: ${info.commitAuthor}` : null,
    `Created: ${info.createdAt}`,
    info.readyAt ? `Ready: ${info.readyAt}` : null,
    `Target: ${info.target}`,
    `Aliases Assigned: ${String(info.aliasAssigned)}`,
  ].filter((l): l is string => l !== null);
  return `## Deployment Status\n${lines.join("\n")}`;
}

function buildAvailabilitySection(avail: AliasAvailability | null): string | null {
  if (!avail) return null;
  const lines: string[] = [`Desired Alias: ${avail.desiredAlias}`, `Status: ${avail.status}`];
  if (avail.status === "OCCUPIED_BY_OTHER_DEPLOYMENT") {
    lines.push(`Current Deployment: ${avail.currentDeploymentId}`);
  }
  return `## Alias Availability Check\n${lines.join("\n")}`;
}

function buildHints(
  deployInfo: DeploymentInfo,
  assignedAliases: AssignedAlias[],
  aliasAvailability: AliasAvailability | null,
  desiredAlias: string | undefined,
  degraded: string[],
): string[] {
  const hints: string[] = [
    "Deployment state values: BUILDING, ERROR, INITIALIZING, QUEUED, READY, CANCELED",
    "Alias availability statuses: UNASSIGNED (free to assign), ALREADY_ASSIGNED_TO_THIS_DEPLOYMENT (no action needed), OCCUPIED_BY_OTHER_DEPLOYMENT (must reassign before use)",
    "Aliases assigned to a deployment persist until explicitly deleted or reassigned to a different deployment via the addDeploymentAlias API",
  ];
  if (deployInfo.state !== "READY") {
    hints.push(
      `Deployment is in state '${deployInfo.state}' — alias assignment may not succeed until the deployment reaches READY state`,
    );
  }
  if (assignedAliases.length === 0) {
    hints.push(
      "No aliases are currently assigned to this deployment — use createDeploymentAlias (POST /v2/deployments/{id}/aliases) to assign one",
    );
  }
  if (aliasAvailability?.status === "OCCUPIED_BY_OTHER_DEPLOYMENT") {
    const occ = aliasAvailability as {
      desiredAlias: string;
      currentDeploymentId: string;
    };
    hints.push(
      `Desired alias '${occ.desiredAlias}' is currently assigned to deployment ${occ.currentDeploymentId} — delete or reassign the existing binding before pointing it to this deployment`,
    );
  }
  if (aliasAvailability?.status === "UNASSIGNED") {
    hints.push(
      `Desired alias '${desiredAlias ?? ""}' is free — ready to assign to deployment ${deployInfo.id} via POST /v2/deployments/${deployInfo.id}/aliases`,
    );
  }
  if (degraded.length > 0) {
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable`);
  }
  return hints;
}

// ─── Handler ─────────────────────────────────────────────────────

export const previewAliasStatusHandler = async (rawParams: Record<string, unknown>, ctx: ToolContext<VercelClient>): Promise<ToolResult> => {
  const params = rawParams as unknown as PreviewAliasStatusParams;
  validateRequiredString(params.project_id, "project_id");
  validateRequiredString(params.branch, "branch");

  // Step 1: c1 — list deployments
  const deploysResp = await fetchDeployments(ctx, params);
  const branchDeploy = deriveBranchDeployment(deploysResp.deployments ?? [], params.branch);

  // Step 2: c2 + c4 in parallel (c4 only if desired_alias provided)
  const [c2Result, c4Result] = await Promise.allSettled([
    fetchDeploymentDetail(ctx, branchDeploy.uid, params.team_id),
    params.desired_alias
      ? fetchAliasDetail(ctx, params.desired_alias, params.team_id)
      : Promise.resolve(null),
  ]);

  if (c2Result.status === "rejected") {
    throw noDataError("Deployment", `detail for ${branchDeploy.uid}`);
  }
  const detail = c2Result.value;
  const c4Failed = c4Result.status === "rejected";
  const degraded: string[] = [];
  if (params.desired_alias && c4Failed) degraded.push("Alias");

  // Step 3: c3 — list deployment aliases
  const aliasesResp = await fetchDeploymentAliases(ctx, detail.uid, params.team_id);

  // Transform t2, t3, t4, t5
  const deployInfo = extractDeploymentInfo(detail);
  const assignedAliases = extractAssignedAliases(aliasesResp.aliases ?? []);
  const c4Value = c4Result.status === "fulfilled" ? c4Result.value : null;
  const aliasAvailability =
    params.desired_alias && !c4Failed
      ? computeAliasAvailability(c4Value, params.desired_alias, deployInfo.id)
      : null;

  // Format output
  const budget = getTokenBudget("concise", ctx.env);
  const maxResults = getMaxResults("concise");
  const total = assignedAliases.length;
  const shownAliases = assignedAliases.slice(0, maxResults);

  const contextLine = `Showing preview deployment for branch '${params.branch}' on project '${params.project_id}' — ${total} alias(es) currently assigned`;
  const kvSection = buildDeploymentKV(deployInfo);

  const aliasHeaders = ["Alias", "Created At"];
  const aliasRows: Record<string, string>[] = shownAliases.map((a) => ({
    "Alias": a.alias,
    "Created At": a.createdAt,
  }));
  const tableSection = `## Assigned Aliases\n${shownAliases.length > 0 ? formatCSV(aliasHeaders, aliasRows) : "(none)"}`;
  const availSection = buildAvailabilitySection(aliasAvailability);

  const sections = [contextLine, kvSection, tableSection];
  if (availSection) sections.push(availSection);
  const content = sections.join("\n\n");

  const { content: trimmed, pagination } = enforceTokenBudget(
    content,
    budget,
    Math.max(total, 1),
    Math.max(shownAliases.length, 1),
    0,
  );

  const hints = buildHints(
    deployInfo,
    assignedAliases,
    aliasAvailability,
    params.desired_alias,
    degraded,
  );

  return { content: trimmed, hints, pagination };
};

void PreviewAliasStatusInput;
