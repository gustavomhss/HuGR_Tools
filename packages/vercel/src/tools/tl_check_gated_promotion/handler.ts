import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { VercelClient } from "../../adapter/client.js";
import { CheckGatedPromotionInput } from "./schema.js";
import type {
  CheckGatedPromotionParams,
  DeploymentListItem,
  DeploymentDetail,
  CheckItem,
  CheckDetail,
  AliasItem,
  DeploymentState,
  BlockingCheckItem,
  CheckSummary,
  AliasContext,
  PromotionVerdict,
  PromotionVerdictBlocker,
} from "./types.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/vercel-output.js";
import { noDataError, validateRequiredString } from "../../adapter/vercel-errors.js";

// ─── Query builder ───────────────────────────────────────────────

function buildQuery(
  params: CheckGatedPromotionParams,
  extra: Record<string, string> = {},
): Record<string, string> {
  const q: Record<string, string> = { ...extra };
  if (params.team_id) q["teamId"] = params.team_id;
  return q;
}

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchDeployments(
  ctx: ToolContext<VercelClient>,
  params: CheckGatedPromotionParams,
): Promise<DeploymentListItem[]> {
  const q = buildQuery(params, {
    projectId: params.project_id,
    target: "production",
    limit: "5",
  });
  const res = await ctx.provider.get<{ deployments: DeploymentListItem[] }>("/v6/deployments", q);
  return res.deployments ?? [];
}

async function fetchDeployment(
  ctx: ToolContext<VercelClient>,
  params: CheckGatedPromotionParams,
  id: string,
): Promise<DeploymentDetail> {
  const q = buildQuery(params);
  return ctx.provider.get<DeploymentDetail>(`/v13/deployments/${id}`, q);
}

async function fetchChecks(
  ctx: ToolContext<VercelClient>,
  params: CheckGatedPromotionParams,
  deploymentId: string,
): Promise<CheckItem[]> {
  const q = buildQuery(params);
  const res = await ctx.provider.get<{ checks: CheckItem[] }>(
    `/v1/deployments/${deploymentId}/checks`,
    q,
  );
  return res.checks ?? [];
}

async function fetchCheckDetail(
  ctx: ToolContext<VercelClient>,
  params: CheckGatedPromotionParams,
  deploymentId: string,
  checkId: string,
): Promise<CheckDetail | null> {
  const q = buildQuery(params);
  const res = await ctx.provider.get<CheckDetail | null>(
    `/v1/deployments/${deploymentId}/checks/${checkId}`,
    q,
  );
  return res ?? null;
}

async function fetchAlias(
  ctx: ToolContext<VercelClient>,
  params: CheckGatedPromotionParams,
  alias: string,
): Promise<AliasItem | null> {
  const q = buildQuery(params);
  const res = await ctx.provider.get<AliasItem | null>(`/v4/aliases/${alias}`, q);
  return res ?? null;
}

async function fetchDeploymentAliases(
  ctx: ToolContext<VercelClient>,
  params: CheckGatedPromotionParams,
  deploymentId: string,
): Promise<AliasItem[]> {
  const q = buildQuery(params);
  const res = await ctx.provider.get<{ aliases: AliasItem[] }>(
    `/v2/deployments/${deploymentId}/aliases`,
    q,
  );
  return res?.aliases ?? [];
}

// ─── Transform helpers ───────────────────────────────────────────

function extractDeploymentState(d: DeploymentDetail): DeploymentState {
  return {
    id: d.id,
    url: d.url,
    state: d.state,
    target: d.target ?? "preview",
    createdAt: new Date(d.createdAt).toISOString(),
    readyAt: d.readyAt ? new Date(d.readyAt).toISOString() : null,
    buildingAt: d.buildingAt ? new Date(d.buildingAt).toISOString() : null,
    branch: d.meta?.githubCommitRef ?? "unknown",
    commitSha: (d.meta?.githubCommitSha ?? "").slice(0, 7) || "unknown",
    commitMessage: d.meta?.githubCommitMessage ?? "unknown",
    author: d.meta?.githubCommitAuthorName ?? "unknown",
  };
}

function aggregateChecks(checks: CheckItem[]): CheckSummary {
  const list = checks ?? [];
  const blocking_list: BlockingCheckItem[] = list
    .filter(
      (c) =>
        c.blocking === true &&
        (c.conclusion === "failed" || (c.status === "running" && c.conclusion !== "succeeded")),
    )
    .sort((a, b) => b.createdAt - a.createdAt)
    .map((c) => ({
      ...c,
      output_title: null,
      output_summary: null,
      output_text: null,
    }));
  return {
    total: list.length,
    passed: list.filter((c) => c.conclusion === "succeeded").length,
    failed: list.filter((c) => c.conclusion === "failed").length,
    running: list.filter((c) => c.status === "running").length,
    skipped: list.filter((c) => c.conclusion === "skipped").length,
    blocking_list,
  };
}

function enrichCheckSummary(
  summary: CheckSummary,
  detail: CheckDetail | null,
): CheckSummary {
  if (detail == null || summary.blocking_list.length === 0) {
    return summary;
  }
  const enriched: BlockingCheckItem = {
    ...summary.blocking_list[0]!,
    output_title: detail.output?.title ?? null,
    output_summary: detail.output?.summary ?? null,
    output_text: detail.output?.text ?? null,
    rerequestable: detail.rerequestable ?? summary.blocking_list[0]!.rerequestable,
    detailsUrl: detail.detailsUrl ?? summary.blocking_list[0]!.detailsUrl ?? null,
    completedAt: detail.completedAt ?? null,
  };
  return { ...summary, blocking_list: [enriched, ...summary.blocking_list.slice(1)] };
}

function computeVerdict(
  ds: DeploymentState,
  ec: CheckSummary,
  mode: string,
): PromotionVerdict {
  const deployment_ready = ds.state === "READY";
  const all_checks_passed = ec.failed === 0 && ec.blocking_list.length === 0;
  const overall_ready = deployment_ready && all_checks_passed;
  const verdict = overall_ready ? "PASS" : "BLOCK";
  const blockers: PromotionVerdictBlocker[] = [];
  if (!deployment_ready) {
    blockers.push({
      type: "DEPLOYMENT_STATE",
      detail: `Deployment state is ${ds.state}, expected READY`,
    });
  }
  for (const chk of ec.blocking_list) {
    blockers.push({
      type: "FAILING_CHECK",
      name: chk.name,
      status: chk.status,
      conclusion: chk.conclusion,
      rerequestable: chk.rerequestable ?? false,
      detailsUrl: chk.detailsUrl ?? null,
      output_summary: chk.output_summary ?? null,
    });
  }
  return { verdict, overall_ready, deployment_ready, all_checks_passed, blockers, mode };
}

function buildAliasContext(
  params: CheckGatedPromotionParams,
  aliasInfo: AliasItem | null,
  deplAliases: AliasItem[],
  deploymentId: string,
): AliasContext | null {
  if (params.mode !== "pre_promotion" && aliasInfo == null) return null;
  if (params.alias == null && aliasInfo == null) return null;
  return {
    current_production_alias: aliasInfo?.alias ?? null,
    current_production_deployment_id: aliasInfo?.deploymentId ?? null,
    aliases_on_this_deployment: (deplAliases ?? []).map((a) => a.alias),
    production_already_pointing_here: aliasInfo?.deploymentId === deploymentId,
  };
}

// ─── Output builders ─────────────────────────────────────────────

function buildOutput(
  v: PromotionVerdict,
  ds: DeploymentState,
  ec: CheckSummary,
  shownBlocking: BlockingCheckItem[],
  ac: AliasContext | null,
  params: CheckGatedPromotionParams,
): string {
  const parts: string[] = [];
  const ctx = `Mode: ${params.mode} | Project: ${params.project_id} | Deployment: ${ds.id} | Verdict: ${v.verdict}`;
  parts.push(ctx);

  parts.push("\n## Promotion Verdict");
  parts.push(`Verdict: ${v.verdict}`);
  parts.push(`Overall Ready: ${v.overall_ready}`);
  parts.push(`Deployment Ready: ${v.deployment_ready}`);
  parts.push(`All Checks Passed: ${v.all_checks_passed}`);
  parts.push(`Blockers: ${v.blockers.length}`);

  parts.push("\n## Deployment State");
  const stateHeaders = ["Field", "Value"];
  const stateRows: Record<string, string>[] = [
    { "Field": "ID", "Value": ds.id },
    { "Field": "URL", "Value": ds.url },
    { "Field": "State", "Value": ds.state },
    { "Field": "Target", "Value": ds.target },
    { "Field": "Branch", "Value": ds.branch },
    { "Field": "Commit SHA", "Value": ds.commitSha },
    { "Field": "Commit Message", "Value": ds.commitMessage },
    { "Field": "Author", "Value": ds.author },
    { "Field": "Created At", "Value": ds.createdAt },
    { "Field": "Ready At", "Value": ds.readyAt ?? "N/A" },
  ];
  parts.push(formatCSV(stateHeaders, stateRows));

  parts.push("\n## Check Gate Summary");
  parts.push(`Total: ${ec.total} | Passed: ${ec.passed} | Failed: ${ec.failed} | Running: ${ec.running} | Skipped: ${ec.skipped}`);

  if (shownBlocking.length > 0) {
    parts.push("\n## Blocking Checks");
    const checkHeaders = ["Check Name", "Status", "Conclusion", "Blocking", "Re-runnable", "Details URL"];
    const checkRows: Record<string, string>[] = shownBlocking.map((c) => ({
      "Check Name": c.name,
      "Status": c.status,
      "Conclusion": c.conclusion ?? "N/A",
      "Blocking": String(c.blocking ?? false),
      "Re-runnable": String(c.rerequestable ?? false),
      "Details URL": c.detailsUrl ?? "N/A",
    }));
    parts.push(formatCSV(checkHeaders, checkRows));
  }

  if (ac !== null) {
    parts.push("\n## Alias Status");
    parts.push(`Current Production Alias: ${ac.current_production_alias ?? "N/A"}`);
    parts.push(`Current Production Deployment: ${ac.current_production_deployment_id ?? "N/A"}`);
    parts.push(`Already Pointing Here: ${ac.production_already_pointing_here}`);
    parts.push(`Aliases on This Deployment: ${ac.aliases_on_this_deployment.join(", ") || "None"}`);
  }

  return parts.join("\n");
}

function buildHints(
  v: PromotionVerdict,
  ds: DeploymentState,
  ec: CheckSummary,
  ac: AliasContext | null,
  params: CheckGatedPromotionParams,
): string[] {
  const hints: string[] = [
    "Deployment states: QUEUED=waiting to build, BUILDING=in progress, READY=build complete and promotion-eligible, ERROR=build failed, CANCELED=aborted.",
    "Check status values: 'registered'=not yet started, 'running'=in progress, 'completed'=finished. Check conclusion values: 'succeeded'=passed, 'failed'=failed, 'skipped'=bypassed, 'canceled'=aborted.",
    "A PASS verdict requires: deployment.state === 'READY' AND no blocking checks with conclusion === 'failed' AND no blocking checks still running.",
    "Production alias swap (pre_promotion mode) is safe only when verdict === 'PASS' AND alias_context.production_already_pointing_here === false.",
    "To re-run a rerequestable failing check, use the Vercel dashboard check details URL or call the rerequestDeploymentCheck API endpoint.",
  ];

  if (v.verdict === "BLOCK" && ec.failed > 0) {
    hints.push(`${ec.failed} check(s) failed — resolve all failing checks before promoting to production`);
  }
  if (v.verdict === "BLOCK" && ec.running > 0) {
    hints.push(`${ec.running} check(s) still running — wait for completion before re-assessing promotion readiness`);
  }
  if (v.verdict === "BLOCK" && ds.state !== "READY") {
    hints.push(`Deployment is in state '${ds.state}' — cannot promote until deployment reaches READY state`);
  }
  if (
    params.mode === "pre_promotion" &&
    v.overall_ready === true &&
    ac !== null &&
    ac.production_already_pointing_here === true
  ) {
    hints.push("Production alias is already pointing to this deployment — no alias swap needed");
  }
  if (
    params.mode === "pipeline_unblock" &&
    v.blockers.length > 0 &&
    v.blockers[0]?.rerequestable === true
  ) {
    hints.push(`Blocking check '${v.blockers[0].name ?? ""}' is re-runnable — trigger a re-request to unblock the pipeline`);
  }
  if (ec.total === 0) {
    hints.push("No checks registered for this deployment — verify check configuration using tl_check_config_audit");
  }
  if (params.mode === "pre_promotion" && ac === null) {
    hints.push(
      "No 'alias' parameter provided — alias status section is unavailable. Pass the production alias name to enable full pre_promotion assessment",
    );
  }
  return hints;
}

// ─── Handler ─────────────────────────────────────────────────────

export const checkGatedPromotionHandler = async (rawParams: Record<string, unknown>, ctx: ToolContext<VercelClient>): Promise<ToolResult> => {
  const params = rawParams as unknown as CheckGatedPromotionParams;
  validateRequiredString(params.project_id, "project_id");
  validateRequiredString(params.mode, "mode");

  // Step 1: Critical path — sequential
  const deplList = await fetchDeployments(ctx, params);
  const candidateId = params.deployment_id ?? deplList[0]?.uid ?? deplList[0]?.id;
  if (!candidateId) {
    throw noDataError("Deployment", `project ${params.project_id}`);
  }

  const deployment = await fetchDeployment(ctx, params, candidateId);
  const checks = await fetchChecks(ctx, params, deployment.id);

  // Step 2: Transform t2, t3
  const deploymentState = extractDeploymentState(deployment);
  const checkSummary = aggregateChecks(checks);

  // Step 3: Parallel enrichment — c4, c5, c6
  const firstBlockerId = checkSummary.blocking_list[0]?.id ?? null;
  const [r4, r5, r6] = await Promise.allSettled([
    firstBlockerId != null
      ? fetchCheckDetail(ctx, params, deployment.id, firstBlockerId)
      : Promise.resolve(null),
    params.alias != null
      ? fetchAlias(ctx, params, params.alias)
      : Promise.resolve(null),
    fetchDeploymentAliases(ctx, params, deployment.id),
  ]);

  const checkDetail = r4.status === "fulfilled" ? r4.value : null;
  const aliasInfo = r5.status === "fulfilled" ? r5.value : null;
  const deplAliases = r6.status === "fulfilled" ? (r6.value ?? []) : [];
  const degraded: string[] = [];
  if (r4.status === "rejected" && firstBlockerId != null) degraded.push("CheckDetail");
  if (r5.status === "rejected" && params.alias != null) degraded.push("AliasInfo");
  if (r6.status === "rejected") degraded.push("DeploymentAliases");

  // Step 4: Enrich t4, t5, t6
  const enriched = enrichCheckSummary(checkSummary, checkDetail);
  const verdict = computeVerdict(deploymentState, enriched, params.mode);
  const aliasCtx = buildAliasContext(params, aliasInfo, deplAliases, deployment.id);

  // Step 5: Format output
  const budget = getTokenBudget("concise", ctx.env);
  const maxResults = getMaxResults("concise");
  const total = enriched.blocking_list.length;
  const shownBlocking = enriched.blocking_list.slice(0, maxResults);
  const content = buildOutput(verdict, deploymentState, enriched, shownBlocking, aliasCtx, params);
  const { content: trimmed, pagination } = enforceTokenBudget(
    content,
    budget,
    total,
    shownBlocking.length,
    0,
  );

  // Step 6: Hints
  const hints = buildHints(verdict, deploymentState, enriched, aliasCtx, params);
  if (degraded.length > 0) {
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable`);
  }

  return { content: trimmed, hints, pagination };
};

void CheckGatedPromotionInput;
