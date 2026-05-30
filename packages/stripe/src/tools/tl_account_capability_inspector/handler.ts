import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { StripeClient } from "../../adapter/client.js";
import { AccountCapabilityInspectorInput } from "./schema.js";
import type {
  AccountCapabilityInspectorParams,
  AccountResponse,
  CapabilityItem,
  StripeListResponse,
  ChargeItem,
  AccountSummary,
  AccountStatus,
  CapabilityRow,
  RequirementsByParty,
  ChargeFailures,
  Summary,
} from "./types.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/stripe-output.js";
import { noDataError, validateRequiredString} from "../../adapter/stripe-errors.js";

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchAccount(ctx: ToolContext<StripeClient>, accountId: string): Promise<AccountResponse> {
  return ctx.provider.get<AccountResponse>(`/v1/accounts/${accountId}`, {});
}

async function fetchCapabilities(
  ctx: ToolContext<StripeClient>,
  accountId: string,
): Promise<StripeListResponse<CapabilityItem>> {
  return ctx.provider.get<StripeListResponse<CapabilityItem>>(
    `/v1/accounts/${accountId}/capabilities`,
    {},
  );
}

async function fetchCharges(
  ctx: ToolContext<StripeClient>,
  params: AccountCapabilityInspectorParams,
): Promise<StripeListResponse<ChargeItem>> {
  const sevenDaysAgo = Math.floor(Date.now() / 1000) - 604800;
  const qp: Record<string, string> = {
    limit: String(params.charge_limit ?? 20),
    "created[gte]": String(params.created_after != null ? params.created_after : sevenDaysAgo),
  };
  return ctx.provider.get<StripeListResponse<ChargeItem>>("/v1/charges", qp);
}

async function fetchAccountList(ctx: ToolContext<StripeClient>): Promise<StripeListResponse<AccountSummary>> {
  return ctx.provider.get<StripeListResponse<AccountSummary>>("/v1/accounts", { limit: "10" });
}

// ─── Extract / Derive helpers ────────────────────────────────────

function extractAccountStatus(account: AccountResponse): AccountStatus {
  const reqs = account.requirements;
  return {
    id: account.id,
    email: account.email,
    business_type: account.business_type,
    charges_enabled: account.charges_enabled,
    payouts_enabled: account.payouts_enabled,
    details_submitted: account.details_submitted,
    disabled_reason: reqs?.disabled_reason ?? null,
    account_currently_due: reqs?.currently_due ?? [],
    account_past_due: reqs?.past_due ?? [],
    account_pending_verification: reqs?.pending_verification ?? [],
  };
}

function mapCapabilityRows(capabilities: CapabilityItem[]): CapabilityRow[] {
  return capabilities.map((cap) => {
    const reqs = cap.requirements;
    return {
      id: cap.id,
      status: cap.status,
      requested: cap.requested,
      disabled_reason: reqs?.disabled_reason ?? null,
      currently_due_count: reqs?.currently_due?.length ?? 0,
      past_due_count: reqs?.past_due?.length ?? 0,
      requirements_currently_due: reqs?.currently_due ?? [],
      requirements_past_due: reqs?.past_due ?? [],
    };
  });
}

// ─── Compute helpers ─────────────────────────────────────────────

function deriveResponsibleParty(requirement: string): "merchant" | "stripe" {
  if (
    requirement.startsWith("individual.") ||
    requirement.startsWith("company.") ||
    requirement.startsWith("external_account") ||
    requirement.startsWith("bank_account")
  ) {
    return "merchant";
  }
  return "stripe";
}

function computeRequirementsByParty(capabilities: CapabilityItem[]): RequirementsByParty {
  const seen = new Set<string>();
  const merchant: RequirementsByParty["merchant"] = [];
  const stripe: RequirementsByParty["stripe"] = [];

  for (const cap of capabilities) {
    const allReqs = [
      ...cap.requirements.past_due.map((r) => ({ req: r, urgency: "past_due" as const })),
      ...cap.requirements.currently_due.map((r) => ({ req: r, urgency: "currently_due" as const })),
    ];
    for (const { req, urgency } of allReqs) {
      if (seen.has(req)) continue;
      seen.add(req);
      const item = { capability: cap.id, requirement: req, urgency };
      if (deriveResponsibleParty(req) === "merchant") {
        merchant.push(item);
      } else {
        stripe.push(item);
      }
    }
  }

  return { merchant, stripe };
}

function computeChargeFailures(charges: ChargeItem[]): ChargeFailures {
  const failures = charges
    .filter(
      (c) =>
        c.status === "failed" ||
        c.outcome.type === "issuer_declined" ||
        c.outcome.type === "blocked",
    )
    .sort((a, b) => b.created - a.created);

  const failureCodeCounts: Record<string, number> = {};
  let totalFailedAmount = 0;
  for (const charge of failures) {
    const code = charge.failure_code ?? "unknown";
    failureCodeCounts[code] = (failureCodeCounts[code] ?? 0) + 1;
    totalFailedAmount += charge.amount;
  }

  return { failures, failureCodeCounts, totalFailed: failures.length, totalFailedAmount };
}

function computeSummary(
  accountStatus: AccountStatus,
  capabilityRows: CapabilityRow[],
  chargeFailures: ChargeFailures,
  isEngineering: boolean,
): Summary {
  const blocked_count = capabilityRows.filter((c) => c.status !== "active").length;
  const active_count = capabilityRows.filter((c) => c.status === "active").length;
  const allCurrentlyDue = new Set([
    ...accountStatus.account_currently_due,
    ...capabilityRows.flatMap((c) => c.requirements_currently_due),
  ]);
  const allPastDue = new Set([
    ...accountStatus.account_past_due,
    ...capabilityRows.flatMap((c) => c.requirements_past_due),
  ]);
  return {
    blocked_count,
    active_count,
    open_requirements: allCurrentlyDue.size,
    past_due_count: allPastDue.size,
    failed_charge_count: isEngineering ? chargeFailures.totalFailed : 0,
    failed_charge_amount_cents: isEngineering ? chargeFailures.totalFailedAmount : 0,
  };
}

// ─── Output builders ─────────────────────────────────────────────

function buildAccountStatusSection(status: AccountStatus): string {
  const lines = [
    `ID: ${status.id}`,
    `Email: ${status.email}`,
    `Business Type: ${status.business_type}`,
    `Charges Enabled: ${status.charges_enabled}`,
    `Payouts Enabled: ${status.payouts_enabled}`,
    `Details Submitted: ${status.details_submitted}`,
    `Disabled Reason: ${status.disabled_reason ?? "none"}`,
    `Currently Due: ${status.account_currently_due.join(", ") || "none"}`,
    `Past Due: ${status.account_past_due.join(", ") || "none"}`,
    `Pending Verification: ${status.account_pending_verification.join(", ") || "none"}`,
  ];
  return `## Account Status\n${lines.join("\n")}`;
}

function buildCapabilityTable(rows: CapabilityRow[], max: number): string {
  if (rows.length === 0) return "## Capability Status\nNo capabilities found.";
  const headers = ["Capability", "Status", "Disabled Reason", "Currently Due", "Past Due"];
  const csvRows: Record<string, string>[] = rows.slice(0, max).map((row) => ({
    "Capability": row.id,
    "Status": row.status,
    "Disabled Reason": row.disabled_reason ?? "none",
    "Currently Due": String(row.currently_due_count),
    "Past Due": String(row.past_due_count),
  }));
  return `## Capability Status\n${formatCSV(headers, csvRows)}`;
}

function buildRequirementsTable(byParty: RequirementsByParty, max: number): string {
  const allItems = [
    ...byParty.merchant.map((r) => ({ ...r, party: "merchant" })),
    ...byParty.stripe.map((r) => ({ ...r, party: "stripe" })),
  ];
  if (allItems.length === 0) {
    return "## Pending Requirements by Responsible Party\nNo pending requirements.";
  }
  const headers = ["Responsible Party", "Capability", "Requirement", "Urgency"];
  const csvRows: Record<string, string>[] = allItems.slice(0, max).map((item) => ({
    "Responsible Party": item.party,
    "Capability": item.capability,
    "Requirement": item.requirement,
    "Urgency": item.urgency,
  }));
  return `## Pending Requirements by Responsible Party\n${formatCSV(headers, csvRows)}`;
}

function buildChargeFailureTable(chargeFailures: ChargeFailures, max: number): string {
  if (chargeFailures.failures.length === 0) {
    return "## Charge Failure Timeline (Engineering Mode)\nNo charge failures recorded.";
  }
  const headers = [
    "Charge ID", "Amount", "Currency", "Status", "Failure Code", "Failure Message", "Created",
  ];
  const csvRows: Record<string, string>[] = chargeFailures.failures.slice(0, max).map((c) => ({
    "Charge ID": c.id,
    "Amount": String(c.amount),
    "Currency": c.currency,
    "Status": c.status,
    "Failure Code": c.failure_code ?? "none",
    "Failure Message": c.failure_message ?? "none",
    "Created": String(c.created),
  }));
  return `## Charge Failure Timeline (Engineering Mode)\n${formatCSV(headers, csvRows)}`;
}

function buildFailureCodeFrequencyTable(chargeFailures: ChargeFailures): string {
  const entries = Object.entries(chargeFailures.failureCodeCounts);
  if (entries.length === 0) return "## Failure Code Frequency\nNo failure codes recorded.";
  const sorted = [...entries].sort(([, a], [, b]) => b - a);
  const headers = ["Failure Code", "Count"];
  const csvRows: Record<string, string>[] = sorted.map(([code, count]) => ({
    "Failure Code": code,
    "Count": String(count),
  }));
  return `## Failure Code Frequency\n${formatCSV(headers, csvRows)}`;
}

function buildHints(
  accountStatus: AccountStatus,
  requirementsByParty: RequirementsByParty,
  summary: Summary,
  isEngineering: boolean,
): string[] {
  const hints: string[] = [
    "Capability statuses: active (fully operational), inactive (not requested), pending (under review), restricted (partially blocked), unrestricted_on_request (available on request).",
    "requirements.currently_due items must be collected before the deadline to prevent capability restriction; requirements.past_due are already overdue and may cause immediate blocking.",
    "charges_enabled and payouts_enabled are top-level account gates — even with active capabilities, both must be true for the account to process live transactions.",
    "Amounts in the Charge Failure Timeline are in the smallest currency unit (cents for USD). Divide by 100 for display in major currency units.",
    "Connect platform endpoints require the Stripe-Account header set to the connected account ID to scope charges to that account.",
  ];
  if (!accountStatus.charges_enabled) {
    hints.push(
      "charges_enabled is false at the account level — this blocks ALL charges regardless of individual capability statuses. Resolve account-level requirements first.",
    );
  }
  if (!accountStatus.payouts_enabled) {
    hints.push(
      "payouts_enabled is false — funds received cannot be paid out to the merchant's bank account. Check external_account requirements.",
    );
  }
  if (summary.past_due_count > 0) {
    hints.push(
      `${summary.past_due_count} past_due requirements detected — the account may face imminent further restriction if not resolved urgently.`,
    );
  }
  if (requirementsByParty.merchant.length > 0) {
    hints.push(
      `${requirementsByParty.merchant.length} merchant-responsible requirements pending — these require action from the seller and cannot be resolved by platform support.`,
    );
  }
  if (requirementsByParty.stripe.length > 0) {
    hints.push(
      `${requirementsByParty.stripe.length} Stripe-responsible requirements pending — these are under Stripe's internal review and may resolve without seller action.`,
    );
  }
  if (isEngineering && summary.failed_charge_count > 0) {
    hints.push(
      `${summary.failed_charge_count} charge failures detected totalling ${summary.failed_charge_amount_cents} smallest-currency units. Cross-reference failure codes with the blocked capability to confirm causation.`,
    );
  }
  if (!accountStatus.details_submitted) {
    hints.push(
      "details_submitted is false — the account has not completed the onboarding form. Most capabilities will remain inactive until the seller submits their business details.",
    );
  }
  return hints;
}

// ─── Handler ─────────────────────────────────────────────────────

export const accountCapabilityInspectorHandler = async (rawParams: Record<string, unknown>, ctx: ToolContext<StripeClient>): Promise<ToolResult> => {
  const p = rawParams as Record<string, unknown>;
  validateRequiredString(p, "account_id");
  const params = rawParams as unknown as AccountCapabilityInspectorParams;

  // Step 1: Fetch c1 (CRITICAL) — sequential
  const account = await fetchAccount(ctx, params.account_id);
  if (!account.id) throw noDataError("Account", params.account_id);

  // Step 2: Parallel fetch c2 (CRITICAL), c3 (ENRICHMENT), c4 (OPTIONAL)
  const isEngineering = params.mode !== "onboarding";
  const emptyList: StripeListResponse<ChargeItem> = { object: "list", data: [], has_more: false };
  const [capabilitiesResult, chargesResult, _accountsResult] = await Promise.allSettled([
    fetchCapabilities(ctx, params.account_id),
    isEngineering ? fetchCharges(ctx, params) : Promise.resolve(emptyList),
    fetchAccountList(ctx),
  ]);

  if (capabilitiesResult.status === "rejected") throw capabilitiesResult.reason as Error;
  const capabilities = capabilitiesResult.value.data;

  const degraded: string[] = [];
  const chargesData = chargesResult.status === "fulfilled" ? chargesResult.value.data : [];
  if (isEngineering && chargesResult.status === "rejected") degraded.push("Charge");

  // Step 3: Transform
  const accountStatus = extractAccountStatus(account);
  const capabilityRows = mapCapabilityRows(capabilities);
  const requirementsByParty = computeRequirementsByParty(capabilities);
  const emptyFailures: ChargeFailures = { failures: [], failureCodeCounts: {}, totalFailed: 0, totalFailedAmount: 0 };
  const chargeFailures = isEngineering ? computeChargeFailures(chargesData) : emptyFailures;
  const summary = computeSummary(accountStatus, capabilityRows, chargeFailures, isEngineering);

  // Step 4: Format output
  const budget = getTokenBudget("concise", ctx.env);
  const maxResults = getMaxResults("concise");
  const contextLine = `Account ${params.account_id} — ${summary.blocked_count} capabilities blocked, ${summary.open_requirements} requirements pending, ${summary.failed_charge_count} charge failures`;
  const sections: string[] = [
    contextLine,
    buildAccountStatusSection(accountStatus),
    buildCapabilityTable(capabilityRows, maxResults),
    buildRequirementsTable(requirementsByParty, maxResults),
  ];

  if (isEngineering) {
    sections.push(buildChargeFailureTable(chargeFailures, maxResults));
    sections.push(buildFailureCodeFrequencyTable(chargeFailures));
  }
  if (degraded.length > 0) {
    sections.push(`Partial data: ${degraded.join(", ")} API(s) unavailable — charge failure timeline not available.`);
  }

  const total = capabilityRows.length + (isEngineering ? chargeFailures.failures.length : 0);
  const shown = Math.min(total, maxResults);
  const content = sections.join("\n\n");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, total, shown, 0);

  // Step 5: Hints
  const hints = buildHints(accountStatus, requirementsByParty, summary, isEngineering);

  return { content: trimmed, hints, pagination };
};

void AccountCapabilityInspectorInput;
