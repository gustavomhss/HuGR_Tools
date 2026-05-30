import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { VercelClient } from "../../adapter/client.js";
import { DeploymentFailureTriageInput } from "./schema.js";
import type {
  DeploymentFailureTriageParams,
  DeploymentDetail,
  CheckItem,
  AliasItem,
  TriageReport,
} from "./types.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/vercel-output.js";
import { noDataError, validateRequiredString } from "../../adapter/vercel-errors.js";

// ─── Internal raw API response types ────────────────────────────

interface DeploymentListItem {
  uid: string;
  id?: string;
  url: string;
  state: string;
  name: string;
  createdAt: number;
  target: string | null;
  meta: { githubCommitSha?: string; githubCommitRef?: string; githubCommitMessage?: string };
}

interface DeploymentDetailRaw {
  id: string;
  url: string;
  state: string;
  name: string;
  createdAt: number;
  errorCode?: string | null;
  errorMessage?: string | null;
  errorStep?: string | null;
  errorLink?: string | null;
  target?: string | null;
  meta?: {
    githubCommitSha?: string;
    githubCommitMessage?: string;
    githubCommitRef?: string;
    githubRepo?: string;
  };
}

interface CheckRaw {
  id: string;
  name: string;
  status: string;
  conclusion: string;
  completedAt: number;
  output?: { summary?: string };
}

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchDeployments(
  ctx: ToolContext<VercelClient>,
  params: DeploymentFailureTriageParams,
): Promise<{ deployments: DeploymentListItem[] }> {
  const queryParams: Record<string, string> = {
    projectId: params.project_id_or_name,
    state: "ERROR",
    limit: String(params.limit ?? 5),
  };
  if (params.team_id) queryParams["teamId"] = params.team_id;
  return ctx.provider.get<{ deployments: DeploymentListItem[] }>("/v6/deployments", queryParams);
}

async function fetchDeploymentDetail(
  ctx: ToolContext<VercelClient>,
  params: { id: string; team_id?: string },
): Promise<DeploymentDetailRaw> {
  const queryParams: Record<string, string> = {};
  if (params.team_id) queryParams["teamId"] = params.team_id;
  return ctx.provider.get<DeploymentDetailRaw>(`/v13/deployments/${params.id}`, queryParams);
}

async function fetchChecks(
  ctx: ToolContext<VercelClient>,
  params: { deploymentId: string; team_id?: string },
): Promise<{ checks: CheckRaw[] }> {
  const queryParams: Record<string, string> = {};
  if (params.team_id) queryParams["teamId"] = params.team_id;
  return ctx.provider.get<{ checks: CheckRaw[] }>(
    `/v1/deployments/${params.deploymentId}/checks`,
    queryParams,
  );
}

async function fetchAliases(
  ctx: ToolContext<VercelClient>,
  params: { projectId: string; team_id?: string },
): Promise<{ aliases: AliasItem[] }> {
  const queryParams: Record<string, string> = { projectId: params.projectId, limit: "10" };
  if (params.team_id) queryParams["teamId"] = params.team_id;
  return ctx.provider.get<{ aliases: AliasItem[] }>("/v4/aliases", queryParams);
}

// ─── Extract / derive helpers ────────────────────────────────────

function extractDeploymentDetail(raw: DeploymentDetailRaw): DeploymentDetail {
  return {
    id: raw.id,
    url: raw.url,
    state: raw.state,
    name: raw.name,
    createdAt: raw.createdAt,
    errorCode: raw.errorCode ?? null,
    errorMessage: raw.errorMessage ?? null,
    errorStep: raw.errorStep ?? null,
    errorLink: raw.errorLink ?? null,
    target: raw.target ?? null,
    commitSha: raw.meta?.githubCommitSha ?? null,
    commitMessage: raw.meta?.githubCommitMessage ?? null,
    commitRef: raw.meta?.githubCommitRef ?? null,
    repo: raw.meta?.githubRepo ?? null,
  };
}

function deriveFailedChecks(
  raw: { checks: CheckRaw[] } | null,
): { failed: CheckItem[]; total: number } {
  const checks = raw?.checks ?? [];
  const failed = checks
    .filter((c) => c.conclusion === "failure")
    .sort((a, b) => b.completedAt - a.completedAt)
    .map((c) => ({
      id: c.id,
      name: c.name,
      status: c.status,
      conclusion: c.conclusion,
      completedAt: c.completedAt,
      summary: c.output?.summary ?? "",
    }));
  return { failed, total: checks.length };
}

function deriveProductionAliases(raw: { aliases: AliasItem[] } | null): AliasItem[] {
  const aliases = raw?.aliases ?? [];
  return aliases
    .filter((a) => !a.alias.endsWith(".vercel.app"))
    .sort((a, b) => b.createdAt - a.createdAt)
    .slice(0, 5);
}

// ─── Format helpers ──────────────────────────────────────────────

function formatKVSection(detail: DeploymentDetail): string {
  const ts = new Date(detail.createdAt).toISOString();
  return [
    "## Deployment Failure Summary",
    `ID: ${detail.id}`,
    `Name: ${detail.name}`,
    `State: ${detail.state}`,
    `URL: ${detail.url}`,
    `Target: ${detail.target ?? "—"}`,
    `Created At: ${ts}`,
    `Error Code: ${detail.errorCode ?? "—"}`,
    `Error Message: ${detail.errorMessage ?? "—"}`,
    `Error Step: ${detail.errorStep ?? "—"}`,
    `Commit SHA: ${detail.commitSha ?? "—"}`,
    `Commit Ref: ${detail.commitRef ?? "—"}`,
    `Commit Message: ${detail.commitMessage ?? "—"}`,
    `Repository: ${detail.repo ?? "—"}`,
  ].join("\n");
}

function buildTriageReport(
  detail: DeploymentDetail,
  failedChecks: CheckItem[],
  allChecksCount: number,
  productionAliases: AliasItem[],
): TriageReport {
  return {
    deployment: detail,
    failed_checks: failedChecks,
    all_checks_count: allChecksCount,
    failed_checks_count: failedChecks.length,
    production_aliases: productionAliases,
    alias_count: productionAliases.length,
    rollback_target_alias: productionAliases[0]?.alias ?? null,
    rollback_target_deployment_id: productionAliases[0]?.deploymentId ?? null,
  };
}

// ─── Handler ─────────────────────────────────────────────────────

export const deploymentFailureTriageHandler = async (rawParams: Record<string, unknown>, ctx: ToolContext<VercelClient>): Promise<ToolResult> => {
  const params = rawParams as unknown as DeploymentFailureTriageParams;
  validateRequiredString(params.project_id_or_name, "project_id_or_name");

  // ── Step 1: Fetch data ──────────────────────────────────────

  // c1: List ERROR deployments (CRITICAL)
  const deployListResponse = await fetchDeployments(ctx, params);
  const deployments = deployListResponse.deployments ?? [];
  if (deployments.length === 0) {
    throw noDataError("Deployment", `project ${params.project_id_or_name} in ERROR state`);
  }
  const mostRecent = deployments[0]!;

  // c2: Get deployment detail (CRITICAL, sequential after c1)
  const detailRaw = await fetchDeploymentDetail(ctx, {
    id: mostRecent.uid ?? mostRecent.id ?? "",
    team_id: params.team_id,
  });

  // c3 + c4: ENRICHMENT — parallel, graceful degradation
  const degraded: string[] = [];
  const [checksResult, aliasesResult] = await Promise.allSettled([
    fetchChecks(ctx, { deploymentId: detailRaw.id, team_id: params.team_id }),
    fetchAliases(ctx, { projectId: params.project_id_or_name, team_id: params.team_id }),
  ]);
  const checksRaw = checksResult.status === "fulfilled" ? checksResult.value : null;
  const aliasesRaw = aliasesResult.status === "fulfilled" ? aliasesResult.value : null;
  if (checksResult.status === "rejected") degraded.push("Checks");
  if (aliasesResult.status === "rejected") degraded.push("Aliases");

  // ── Step 2: Transform ───────────────────────────────────────

  const deploymentDetail = extractDeploymentDetail(detailRaw);
  const { failed: failedChecks, total: allChecksCount } = deriveFailedChecks(checksRaw);
  const productionAliases = deriveProductionAliases(aliasesRaw);
  const triageReport = buildTriageReport(
    deploymentDetail,
    failedChecks,
    allChecksCount,
    productionAliases,
  );

  // ── Step 3: Format output ───────────────────────────────────

  const budget = getTokenBudget("concise", ctx.env);
  const maxResults = getMaxResults("concise");

  const contextLine =
    `Deployment ${deploymentDetail.id} in ERROR state for project ${params.project_id_or_name}` +
    ` — ${triageReport.failed_checks_count}/${triageReport.all_checks_count} checks failed,` +
    ` ${triageReport.alias_count} production aliases found`;

  const kvSection = formatKVSection(deploymentDetail);

  const checkHeaders = ["Check Name", "Status", "Conclusion", "Summary"];
  const checkRows: Record<string, string>[] = failedChecks.slice(0, maxResults).map((c) => ({
    "Check Name": c.name,
    "Status": c.status,
    "Conclusion": c.conclusion,
    "Summary": c.summary,
  }));
  const checksSection =
    `## Failed Checks\n` +
    (checkRows.length > 0 ? formatCSV(checkHeaders, checkRows) : "(none)");

  const aliasHeaders = ["Alias", "Deployment ID", "Created At"];
  const aliasRows: Record<string, string>[] = productionAliases.slice(0, maxResults).map((a) => ({
    "Alias": a.alias,
    "Deployment ID": a.deploymentId,
    "Created At": new Date(a.createdAt).toISOString(),
  }));
  const aliasesSection =
    `## Production Aliases & Rollback Targets\n` +
    (aliasRows.length > 0 ? formatCSV(aliasHeaders, aliasRows) : "(none)");

  const content = [contextLine, kvSection, checksSection, aliasesSection].join("\n\n");

  const { content: trimmed, pagination } = enforceTokenBudget(
    content,
    budget,
    deployments.length,
    1,
    0,
  );

  // ── Step 4: Hints ───────────────────────────────────────────

  const hints: string[] = [
    "Vercel deployment states: QUEUED, BUILDING, READY, ERROR, CANCELED",
    "Check conclusions: success, failure, neutral, cancelled, skipped, timed_out, action_required",
    "To rollback: re-assign the production alias to the rollback target deployment ID using the Vercel dashboard or CLI: vercel alias set <alias> <deploymentUrl>",
  ];
  if (triageReport.failed_checks_count > 0) {
    hints.push(
      `${triageReport.failed_checks_count} check(s) reported failure — inspect check summaries above for root cause`,
    );
  }
  if (deploymentDetail.errorCode != null) {
    hints.push(
      `Build error code: ${deploymentDetail.errorCode} — ${deploymentDetail.errorMessage ?? ""}`,
    );
  }
  if (triageReport.rollback_target_alias === null) {
    hints.push(
      "No production (non-.vercel.app) aliases found — rollback target must be determined manually",
    );
  }
  if (triageReport.all_checks_count === 0) {
    hints.push(
      "No CI checks registered for this deployment — failure may be in the build step rather than a check gate",
    );
  }
  if (degraded.length > 0) {
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable`);
  }

  // ── Step 5: Return ─────────────────────────────────────────

  return { content: trimmed, hints, pagination };
};

void DeploymentFailureTriageInput;
