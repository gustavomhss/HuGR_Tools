import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { VercelClient } from "../../adapter/client.js";
import { BillingPeriodReadinessInput } from "./schema.js";
import type { BillingPeriodReadinessParams } from "./types.js";
import type {
  Installation,
  BillingDetail,
  InstallationDetail,
  EnrichedInstallation,
  InstallationsResponse,
} from "./types.js";
import { formatCSV } from "../../adapter/vercel-output.js";
import { enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/vercel-output.js";
import { isVercelFeatureError, featureNotAvailableResult } from "../../adapter/vercel-errors.js";

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchInstallations(
  ctx: ToolContext<VercelClient>,
  params: BillingPeriodReadinessParams,
): Promise<InstallationsResponse> {
  const queryParams: Record<string, string> = {};
  if (params.team_id) queryParams["teamId"] = params.team_id;
  if (params.limit !== undefined) queryParams["limit"] = String(params.limit);
  return ctx.provider.get<InstallationsResponse>("/v1/installations", queryParams);
}

async function fetchInstallationBilling(
  ctx: ToolContext<VercelClient>,
  configId: string,
  teamId?: string | null,
): Promise<BillingDetail> {
  const queryParams: Record<string, string> = {};
  if (teamId) queryParams["teamId"] = teamId;
  try {
    return await ctx.provider.get<BillingDetail>(
      `/v1/installations/${configId}/billing`,
      queryParams,
    );
  } catch (err: unknown) {
    const status =
      typeof err === "object" && err !== null && "status" in err
        ? (err as { status: number }).status
        : 0;
    if (status === 404) {
      return { state: "none", billingPeriodId: null, periodStart: null, periodEnd: null, items: [] };
    }
    return { state: "error", billingPeriodId: null, periodStart: null, periodEnd: null, items: [] };
  }
}

async function fetchInstallationDetail(
  ctx: ToolContext<VercelClient>,
  configId: string,
  teamId?: string | null,
): Promise<InstallationDetail | null> {
  const queryParams: Record<string, string> = {};
  if (teamId) queryParams["teamId"] = teamId;
  try {
    return await ctx.provider.get<InstallationDetail>(
      `/v1/installations/${configId}`,
      queryParams,
    );
  } catch {
    return null;
  }
}

// ─── Enrich helper ───────────────────────────────────────────────

async function enrichInstallation(
  ctx: ToolContext<VercelClient>,
  inst: Installation,
  teamId?: string | null,
): Promise<EnrichedInstallation> {
  const [billingResult, detailResult] = await Promise.allSettled([
    fetchInstallationBilling(ctx, inst.integrationConfigurationId, teamId),
    fetchInstallationDetail(ctx, inst.integrationConfigurationId, teamId),
  ]);

  const billing: BillingDetail =
    billingResult.status === "fulfilled"
      ? billingResult.value
      : { state: "error", billingPeriodId: null, periodStart: null, periodEnd: null, items: [] };

  const detail: InstallationDetail | null =
    detailResult.status === "fulfilled" ? detailResult.value : null;

  return {
    id: inst.id,
    integrationConfigurationId: inst.integrationConfigurationId,
    slug: inst.slug,
    teamId: inst.teamId,
    billingStatus: inst.billingStatus,
    billingDetail: billing,
    createdAt: detail?.createdAt ?? null,
    effectiveBillingState: billing.state,
  };
}

// ─── Transform helpers ───────────────────────────────────────────

function groupByBillingState(enriched: EnrichedInstallation[]): {
  open: EnrichedInstallation[];
  submitted: EnrichedInstallation[];
  finalized: EnrichedInstallation[];
  none: EnrichedInstallation[];
} {
  const open: EnrichedInstallation[] = [];
  const submitted: EnrichedInstallation[] = [];
  const finalized: EnrichedInstallation[] = [];
  const none: EnrichedInstallation[] = [];

  for (const inst of enriched) {
    const state = inst.effectiveBillingState;
    if (state === "open") open.push(inst);
    else if (state === "submitted") submitted.push(inst);
    else if (state === "finalized") finalized.push(inst);
    else none.push(inst);
  }
  return { open, submitted, finalized, none };
}

function sortBySlug(items: EnrichedInstallation[]): EnrichedInstallation[] {
  return [...items].sort((a, b) => {
    if (!a.slug && !b.slug) return 0;
    if (!a.slug) return 1;
    if (!b.slug) return -1;
    return a.slug.toLowerCase().localeCompare(b.slug.toLowerCase());
  });
}

// ─── Format helper ───────────────────────────────────────────────

function buildContent(
  sorted: {
    open: EnrichedInstallation[];
    submitted: EnrichedInstallation[];
    finalized: EnrichedInstallation[];
    none: EnrichedInstallation[];
  },
  contextLine: string,
): string {
  const { open, submitted, finalized, none } = sorted;

  const summaryLines = [
    `Total: ${open.length + submitted.length + finalized.length + none.length}`,
    `Open: ${open.length}`,
    `Submitted: ${submitted.length}`,
    `Finalized: ${finalized.length}`,
    `No Active Billing Period: ${none.length}`,
  ].join("\n");

  const openHeaders = ["Installation ID", "Slug", "Period Start", "Period End", "Line Items"];
  const openRows: Record<string, string>[] = open.map((i) => ({
    "Installation ID": i.id,
    "Slug": i.slug ?? "",
    "Period Start": i.billingDetail.periodStart ?? "",
    "Period End": i.billingDetail.periodEnd ?? "",
    "Line Items": String(i.billingDetail.items.length),
  }));

  const submittedHeaders = ["Installation ID", "Slug", "Period Start", "Period End"];
  const submittedRows: Record<string, string>[] = submitted.map((i) => ({
    "Installation ID": i.id,
    "Slug": i.slug ?? "",
    "Period Start": i.billingDetail.periodStart ?? "",
    "Period End": i.billingDetail.periodEnd ?? "",
  }));

  const finalizedHeaders = ["Installation ID", "Slug", "Period End"];
  const finalizedRows: Record<string, string>[] = finalized.map((i) => ({
    "Installation ID": i.id,
    "Slug": i.slug ?? "",
    "Period End": i.billingDetail.periodEnd ?? "",
  }));

  const noBillingHeaders = ["Installation ID", "Slug", "Created At"];
  const noBillingRows: Record<string, string>[] = none.map((i) => ({
    "Installation ID": i.id,
    "Slug": i.slug ?? "",
    "Created At": i.createdAt ?? "",
  }));

  return [
    contextLine,
    "\n## Summary",
    summaryLines,
    "\n## Open — Ready to Submit",
    formatCSV(openHeaders, openRows),
    "\n## Submitted — Awaiting Finalization",
    formatCSV(submittedHeaders, submittedRows),
    "\n## Finalized",
    formatCSV(finalizedHeaders, finalizedRows),
    "\n## No Active Billing Period",
    formatCSV(noBillingHeaders, noBillingRows),
  ].join("\n");
}

// ─── Handler ─────────────────────────────────────────────────────

export const billingPeriodReadinessHandler = async (rawParams: Record<string, unknown>, ctx: ToolContext<VercelClient>): Promise<ToolResult> => {
  const params = rawParams as unknown as BillingPeriodReadinessParams;

  // Step 1: Fetch installations (CRITICAL)
  let listResponse: InstallationsResponse;
  try {
    listResponse = await fetchInstallations(ctx, params);
  } catch (err) {
    const featureMsg = isVercelFeatureError(err);
    if (featureMsg) return featureNotAvailableResult("Billing Period Readiness", featureMsg);
    throw err;
  }
  const installations = (listResponse.installations ?? []) as Installation[];

  // Step 2: Enrich each installation with billing (c2) and detail (c3) in parallel
  const enrichmentResults = await Promise.allSettled(
    installations.map((inst) => enrichInstallation(ctx, inst, params.team_id)),
  );
  const enriched: EnrichedInstallation[] = enrichmentResults.map((r, i) =>
    r.status === "fulfilled"
      ? r.value
      : {
          id: installations[i]!.id,
          integrationConfigurationId: installations[i]!.integrationConfigurationId,
          slug: installations[i]!.slug,
          teamId: installations[i]!.teamId,
          billingStatus: installations[i]!.billingStatus,
          billingDetail: { state: "error", billingPeriodId: null, periodStart: null, periodEnd: null, items: [] },
          createdAt: null,
          effectiveBillingState: installations[i]!.billingStatus ?? "none",
        },
  );

  // Step 3: Group (t4) and sort (t5)
  const groups = groupByBillingState(enriched);
  const sorted = {
    open: sortBySlug(groups.open),
    submitted: sortBySlug(groups.submitted),
    finalized: sortBySlug(groups.finalized),
    none: sortBySlug(groups.none),
  };

  // Step 4: Format output
  const total = enriched.length;
  const openCount = sorted.open.length;
  const submittedCount = sorted.submitted.length;
  const finalizedCount = sorted.finalized.length;
  const noBillingCount = sorted.none.length;

  const budget = getTokenBudget("concise", ctx.env);
  const maxResults = getMaxResults("concise");
  const shown = Math.min(total, maxResults);

  const contextLine =
    `Showing ${total} installations — ${openCount} open, ${submittedCount} submitted, ` +
    `${finalizedCount} finalized, ${noBillingCount} without active billing period`;

  const content = buildContent(sorted, contextLine);

  const { content: trimmed, pagination } = enforceTokenBudget(
    content, budget, total, shown, 0,
  );

  // Step 5: Hints
  const hints: string[] = [
    "Billing period states: open = charges can still be added; submitted = charges locked for invoicing; finalized = invoice issued and period closed",
    "The monthly marketplace billing submission window is 4 hours — all open periods must be submitted before the window closes to avoid missed revenue",
    "Installations in the 'No Active Billing Period' bucket may require manual billing period initialization before charges can be submitted",
  ];
  if (openCount > 0) {
    hints.push(
      `${openCount} installation(s) have open billing periods ready for charge submission via POST /v1/installations/{integrationConfigurationId}/billing`,
    );
  }
  if (openCount === 0 && submittedCount > 0) {
    hints.push(
      `All open periods submitted — ${submittedCount} period(s) pending finalization via POST /v1/installations/{integrationConfigurationId}/billing/finalize`,
    );
  }
  if (total === 0) {
    hints.push(
      "No marketplace installations found — verify the team has active marketplace integration configurations",
    );
  }
  if (noBillingCount > 0 && total > 0) {
    hints.push(
      `${noBillingCount} installation(s) have no active billing period — initialize billing periods before the submission window opens`,
    );
  }

  return { content: trimmed, hints, pagination };
};

void BillingPeriodReadinessInput;
