import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { VercelClient } from "../../adapter/client.js";
import { BillingAnalysisInput } from "./schema.js";
import type {
  BillingAnalysisParams,
  BillingCharge,
  BillingChargesResponse,
  ContractCommitment,
  ContractCommitmentsResponse,
  TeamInfo,
  CategorySummary,
  EnrichedCommitment,
} from "./types.js";
import {
  formatCSV,
  enforceTokenBudget,
  getTokenBudget,
  getMaxResults,
} from "../../adapter/vercel-output.js";
import { noDataError, validateRequiredString, isVercelFeatureError, featureNotAvailableResult } from "../../adapter/vercel-errors.js";

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchBillingCharges(
  ctx: ToolContext<VercelClient>,
  params: BillingAnalysisParams,
): Promise<BillingChargesResponse> {
  // Vercel API requires 'from' and 'to' as ISO 8601 datetime strings
  const now = new Date();
  const thirtyDaysAgo = new Date(now.getTime() - 30 * 86400000);
  const q: Record<string, string> = {
    teamId: params.team_id,
    limit: String(params.limit ?? 50),
    from: params.start_date ?? thirtyDaysAgo.toISOString(),
    to: params.end_date ?? now.toISOString(),
  };
  return ctx.provider.get<BillingChargesResponse>("/v1/billing/charges", q);
}

async function fetchContractCommitments(
  ctx: ToolContext<VercelClient>,
  params: BillingAnalysisParams,
): Promise<ContractCommitmentsResponse> {
  return ctx.provider.get<ContractCommitmentsResponse>(
    "/v1/billing/contract-commitments",
    { teamId: params.team_id },
  );
}

async function fetchTeam(
  ctx: ToolContext<VercelClient>,
  params: BillingAnalysisParams,
): Promise<TeamInfo> {
  return ctx.provider.get<TeamInfo>(`/v2/teams/${params.team_id}`);
}

// ─── Compute helpers ─────────────────────────────────────────────

function aggregateByCategory(
  charges: BillingCharge[],
): { categorized: CategorySummary[]; grandTotal: number } {
  const map = new Map<string, CategorySummary>();
  for (const c of charges) {
    const entry = map.get(c.category) ?? {
      category: c.category,
      totalAmount: 0,
      chargeCount: 0,
    };
    entry.totalAmount += c.amount;
    entry.chargeCount += 1;
    map.set(c.category, entry);
  }
  const categorized = [...map.values()].sort((a, b) => b.totalAmount - a.totalAmount);
  const grandTotal = charges.reduce((sum, c) => sum + c.amount, 0);
  return { categorized, grandTotal };
}

function computeEnrichedCommitments(
  commitments: ContractCommitment[],
): EnrichedCommitment[] {
  return commitments.map((c) => {
    const utilizationPct = c.amount > 0
      ? Math.round((c.usedAmount / c.amount) * 1000) / 10
      : 0;
    const daysRemaining = Math.ceil(
      (new Date(c.endDate).getTime() - Date.now()) / 86400000,
    );
    return { ...c, utilizationPct, daysRemaining };
  });
}

// ─── Format helpers ──────────────────────────────────────────────

function buildTeamKV(team: TeamInfo | null): string {
  if (team === null) return "## Team Plan Overview\n(unavailable)";
  return [
    "## Team Plan Overview",
    `Team: ${team.name} (${team.slug})`,
    `Plan: ${team.plan}`,
    `Members: ${String(team.memberCount)}`,
    `Team ID: ${team.id}`,
  ].join("\n");
}

function buildCategoryTable(categorized: CategorySummary[]): string {
  if (categorized.length === 0) return "## Billing Summary by Category\n(no charges)";
  const headers = ["Category", "Total Amount", "Charge Count"];
  const rows: Record<string, string>[] = categorized.map((c) => ({
    "Category": c.category,
    "Total Amount": c.totalAmount.toFixed(2),
    "Charge Count": String(c.chargeCount),
  }));
  return `## Billing Summary by Category\n${formatCSV(headers, rows)}`;
}

function buildChargesTable(charges: BillingCharge[], maxResults: number): string {
  if (charges.length === 0) return "## Recent Billing Charges\n(no charges)";
  const shown = charges.slice(0, maxResults);
  const headers = ["Date", "Description", "Category", "Amount"];
  const rows: Record<string, string>[] = shown.map((c) => ({
    "Date": c.createdAt,
    "Description": c.description,
    "Category": c.category,
    "Amount": c.amount.toFixed(2),
  }));
  return `## Recent Billing Charges\n${formatCSV(headers, rows)}`;
}

function buildCommitmentsTable(
  commitments: EnrichedCommitment[],
  maxResults: number,
): string {
  if (commitments.length === 0) return "## Contract Commitments\n(no commitments)";
  const shown = commitments.slice(0, maxResults);
  const headers = [
    "Product", "Committed", "Used", "Remaining",
    "Utilization %", "Days Remaining", "Status",
  ];
  const rows: Record<string, string>[] = shown.map((c) => ({
    "Product": c.product,
    "Committed": c.amount.toFixed(2),
    "Used": c.usedAmount.toFixed(2),
    "Remaining": c.remainingAmount.toFixed(2),
    "Utilization %": String(c.utilizationPct),
    "Days Remaining": String(c.daysRemaining),
    "Status": c.status,
  }));
  return `## Contract Commitments\n${formatCSV(headers, rows)}`;
}

// ─── Handler ─────────────────────────────────────────────────────

export const billingAnalysisHandler = async (rawParams: Record<string, unknown>, ctx: ToolContext<VercelClient>): Promise<ToolResult> => {
  const params = rawParams as unknown as BillingAnalysisParams;
  validateRequiredString(params.team_id, "team_id");

  // Step 1: Fetch data in parallel (Tier B — Promise.allSettled)
  const [r1, r2, r3] = await Promise.allSettled([
    fetchBillingCharges(ctx, params),
    fetchContractCommitments(ctx, params),
    fetchTeam(ctx, params),
  ]);

  // CRITICAL calls — raise on failure
  if (r1.status === "rejected") {
    const featureMsg = isVercelFeatureError(r1.reason);
    if (featureMsg) return featureNotAvailableResult("Billing Analysis", featureMsg);
    throw r1.reason;
  }
  if (r2.status === "rejected") {
    const featureMsg = isVercelFeatureError(r2.reason);
    if (featureMsg) return featureNotAvailableResult("Billing Analysis", featureMsg);
    throw r2.reason;
  }

  // Step 2: Extract
  const charges = r1.value.charges ?? [];
  const commitments = r2.value.commitments ?? [];
  const team = r3.status === "fulfilled" ? r3.value : null;
  const degraded: string[] = [];
  if (r3.status === "rejected") degraded.push("Team");

  if (charges.length === 0 && commitments.length === 0 && team === null) {
    return featureNotAvailableResult("Billing Analysis", `No billing data found for team ${params.team_id}. This may indicate no billable usage or the billing API is not available for your plan.`);
  }

  // Step 3: Transform (t4, t5, t6)
  const { categorized, grandTotal } = aggregateByCategory(charges);
  const sortedCharges = [...charges].sort((a, b) =>
    b.createdAt.localeCompare(a.createdAt),
  );
  const enrichedCommitments = computeEnrichedCommitments(commitments);

  // Step 4: Format output
  const budget = getTokenBudget("concise", ctx.env);
  const maxResults = getMaxResults("concise");
  const chargeCount = charges.length;
  const commitmentCount = commitments.length;

  const contextLine =
    `Billing analysis for team ${params.team_id} — ` +
    `${String(chargeCount)} charges totaling ${grandTotal.toFixed(2)}, ` +
    `${String(commitmentCount)} contract commitments`;

  const content = [
    contextLine,
    "",
    buildTeamKV(team),
    "",
    buildCategoryTable(categorized),
    "",
    buildChargesTable(sortedCharges, maxResults),
    "",
    buildCommitmentsTable(enrichedCommitments, maxResults),
  ].join("\n");

  const { content: trimmed, pagination } = enforceTokenBudget(
    content, budget, chargeCount, Math.min(chargeCount, maxResults), 0,
  );

  // Step 5: Hints
  const hints: string[] = [
    "Billing charges are scoped to the specified teamId; omit teamId to query personal account charges instead",
    "Contract commitments represent pre-purchased usage volumes; amounts are shown in the team's billing currency",
    "Use start_date and end_date (ISO 8601 format) to scope charges to a specific billing period such as a calendar month",
  ];
  if (enrichedCommitments.some((c) => c.utilizationPct > 90)) {
    hints.push(
      "One or more contract commitments exceed 90% utilization — review before expiry to avoid overage charges",
    );
  }
  if (enrichedCommitments.some((c) => c.daysRemaining <= 30 && c.daysRemaining > 0)) {
    hints.push(
      "One or more contract commitments expire within 30 days — contract renewal action may be required",
    );
  }
  if (charges.length === 0) {
    hints.push(
      "No billing charges found for the specified period — verify team_id and date range filters",
    );
  }
  if (team === null) {
    hints.push(
      "Team plan details unavailable — billing charges and commitments are shown without plan context",
    );
  }
  if (degraded.length > 0) {
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable`);
  }

  return { content: trimmed, hints, pagination };
};

void BillingAnalysisInput;
