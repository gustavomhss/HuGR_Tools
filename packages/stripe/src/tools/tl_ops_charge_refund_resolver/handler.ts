import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { StripeClient } from "../../adapter/client.js";
import { OpsChargeRefundResolverInput } from "./schema.js";
import type {
  OpsChargeRefundResolverParams,
  ChargeListResponse,
  ChargeDetail,
  RefundListResponse,
  ChargeItem,
  DuplicateCandidate,
  TargetCharge,
  RefundAnalysis,
  RefundAnalysisItem,
  ResolutionContext,
  RawCharge,
  RawRefund,
} from "./types.js";
import { formatCSV, livemodeMixWarning } from "../../adapter/stripe-output.js";
import { enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/stripe-output.js";
import { noDataError, validateRequiredString, ToolExecutionError } from "../../adapter/stripe-errors.js";

// ─── Fetch helpers ────────────────────────────────────────────────

async function fetchCharges(
  ctx: ToolContext<StripeClient>,
  params: OpsChargeRefundResolverParams,
): Promise<ChargeListResponse> {
  const qp: Record<string, string> = {
    customer: params.customer_id,
    limit: String(params.limit ?? 25),
  };
  if (params.created_after != null) qp["created[gte]"] = String(params.created_after);
  if (params.created_before != null) qp["created[lte]"] = String(params.created_before);
  return ctx.provider.get<ChargeListResponse>("/v1/charges", qp);
}

async function fetchCharge(ctx: ToolContext<StripeClient>, chargeId: string): Promise<ChargeDetail> {
  return ctx.provider.get<ChargeDetail>(`/v1/charges/${chargeId}`, {});
}

async function fetchRefunds(ctx: ToolContext<StripeClient>, chargeId: string): Promise<RefundListResponse> {
  return ctx.provider.get<RefundListResponse>("/v1/refunds", { charge: chargeId, limit: "100" });
}

// ─── Extract / Compute helpers ────────────────────────────────────

function extractChargeItems(data: RawCharge[]): ChargeItem[] {
  return data
    .map((c) => ({
      id: c.id,
      amount: c.amount,
      currency: c.currency,
      status: c.status,
      created: c.created,
      refunded: c.refunded,
      amount_refunded: c.amount_refunded,
      card_last4: c.payment_method_details?.card?.last4 ?? "unknown",
      card_brand: c.payment_method_details?.card?.brand ?? "unknown",
      failure_code: c.failure_code ?? null,
    }))
    .sort((a, b) => a.created - b.created);
}

function computeDuplicateCandidates(charges: ChargeItem[]): DuplicateCandidate[] {
  const groups = new Map<string, ChargeItem[]>();
  for (const charge of charges) {
    const key = `${charge.amount}::${charge.currency}`;
    const group = groups.get(key) ?? [];
    group.push(charge);
    groups.set(key, group);
  }
  const candidates: DuplicateCandidate[] = [];
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    const sorted = [...group].sort((a, b) => a.created - b.created);
    for (let i = 0; i < sorted.length - 1; i++) {
      const a = sorted[i];
      const b = sorted[i + 1];
      if (a == null || b == null) continue;
      const delta = b.created - a.created;
      if (delta <= 300) {
        candidates.push({
          charge_a_id: a.id,
          charge_b_id: b.id,
          amount: a.amount,
          currency: a.currency,
          time_delta_seconds: delta,
          is_same_card: a.card_last4 === b.card_last4,
          charge_a_refunded: a.refunded,
          charge_b_refunded: b.refunded,
        });
      }
    }
  }
  return candidates;
}

function resolveTargetChargeId(
  params: OpsChargeRefundResolverParams,
  mode: string,
  allCharges: ChargeItem[],
  duplicateCandidates: DuplicateCandidate[],
): string {
  if (params.charge_id) return params.charge_id;
  if (mode === "duplicate_charge" && duplicateCandidates.length > 0) {
    const first = duplicateCandidates[0];
    if (first == null) {
      throw new ToolExecutionError(
        "invalid_params",
        "Duplicate candidate list is unexpectedly empty despite length check.",
        "Retry the request or provide an explicit charge_id.",
      );
    }
    return first.charge_b_id;
  }
  const firstCharge = allCharges[0];
  if (firstCharge == null) {
    throw new ToolExecutionError(
      "invalid_params",
      "No charges found for the given customer. Cannot resolve a target charge.",
      "Provide an explicit charge_id or verify the customer has charges in Stripe.",
    );
  }
  return firstCharge.id;
}

function extractTargetCharge(detail: ChargeDetail): TargetCharge {
  return {
    id: detail.id,
    amount: detail.amount,
    currency: detail.currency,
    status: detail.status,
    created: detail.created,
    created_iso: new Date(detail.created * 1000).toISOString(),
    refunded: detail.refunded,
    amount_refunded: detail.amount_refunded,
    payment_intent: detail.payment_intent,
    card_last4: detail.payment_method_details?.card?.last4 ?? null,
    card_brand: detail.payment_method_details?.card?.brand ?? null,
    card_exp_month: detail.payment_method_details?.card?.exp_month ?? null,
    card_exp_year: detail.payment_method_details?.card?.exp_year ?? null,
    failure_code: detail.failure_code ?? null,
    failure_message: detail.failure_message ?? null,
    description: detail.description ?? null,
  };
}

function computeRefundAnalysis(data: RawRefund[]): RefundAnalysis {
  const now = Math.floor(Date.now() / 1000);
  const mapped: RefundAnalysisItem[] = data.map((r) => ({
    id: r.id,
    amount: r.amount,
    currency: r.currency,
    status: r.status,
    reason: r.reason ?? null,
    failure_reason: r.failure_reason ?? null,
    created: r.created,
    age_days: Math.floor((now - r.created) / 86400),
  }));
  const total_refunded_amount = mapped
    .filter((r) => r.status === "succeeded")
    .reduce((s, r) => s + r.amount, 0);
  const pending_count = mapped.filter((r) => r.status === "pending").length;
  const failed_count = mapped.filter((r) => r.status === "failed").length;
  const succeeded_count = mapped.filter((r) => r.status === "succeeded").length;
  const stuck_refunds = mapped.filter((r) => r.status === "pending" && r.age_days > 5);
  return { data: mapped, total_refunded_amount, pending_count, failed_count, succeeded_count, stuck_refunds };
}

function computeResolutionContext(
  mode: string,
  duplicateCandidates: DuplicateCandidate[],
  targetCharge: TargetCharge,
  refundAnalysis: RefundAnalysis,
): ResolutionContext {
  const outstanding_amount = targetCharge.amount - refundAnalysis.total_refunded_amount;
  if (mode === "duplicate_charge") {
    let verdict: string;
    let recommended_action: string;
    if (duplicateCandidates.length === 0) {
      verdict = "no_duplicate_found";
      recommended_action =
        "No action needed — no duplicate pattern detected within the 300-second window";
    } else if (duplicateCandidates.some((p) => p.charge_b_refunded === true)) {
      verdict = "duplicate_already_refunded";
      recommended_action =
        "Refund already issued on the duplicate charge — confirm with customer that refund is visible on their statement and close ticket";
    } else {
      verdict = "duplicate_unresolved_action_required";
      recommended_action =
        "Initiate refund on the newer duplicate charge (charge_b_id) to resolve the duplicate — verify customer intent before proceeding";
    }
    return { mode: "duplicate_charge", verdict, recommended_action, duplicate_count: duplicateCandidates.length, outstanding_amount };
  }
  let recommended_action: string;
  if (
    refundAnalysis.stuck_refunds.length > 0 &&
    refundAnalysis.stuck_refunds.some((r) => r.failure_reason !== null)
  ) {
    recommended_action =
      "One or more refunds have failed with a failure_reason — check failure_reason on each failed refund and retry with an alternative payment method or escalate to Stripe support with the refund IDs";
  } else if (refundAnalysis.stuck_refunds.length > 0) {
    recommended_action =
      "Refund(s) pending for over 5 days — monitor for 10 business days total then escalate to Stripe support with the refund IDs if still unresolved";
  } else if (refundAnalysis.failed_count > 0) {
    recommended_action =
      "Refund(s) in failed state — check failure_reason and retry the refund with an alternative payment method";
  } else {
    recommended_action =
      "No stuck or failed refunds detected — confirm with customer whether the refund has appeared on their statement";
  }
  return {
    mode: "refund_stuck",
    recommended_action,
    outstanding_amount,
    stuck_count: refundAnalysis.stuck_refunds.length,
    failed_count: refundAnalysis.failed_count,
  };
}

// ─── Output builders ──────────────────────────────────────────────

function buildResolutionSummary(ctx: ResolutionContext): string {
  const lines: string[] = [`Mode: ${ctx.mode}`, `Recommended Action: ${ctx.recommended_action}`];
  if (ctx.mode === "duplicate_charge") {
    lines.push(`Verdict: ${ctx.verdict}`, `Duplicate Count: ${ctx.duplicate_count}`);
  } else {
    lines.push(`Stuck Count: ${ctx.stuck_count}`, `Failed Count: ${ctx.failed_count}`);
  }
  lines.push(`Outstanding Amount: ${ctx.outstanding_amount}`);
  return `## Resolution Summary\n${lines.join("\n")}`;
}

function buildTargetChargeTable(charge: TargetCharge): string {
  const headers = ["Charge ID", "Amount", "Currency", "Status", "Created", "Card Brand", "Card Last4", "Refunded", "Amount Refunded"];
  const rows: Record<string, string>[] = [{
    "Charge ID": charge.id,
    "Amount": String(charge.amount),
    "Currency": charge.currency,
    "Status": charge.status,
    "Created": charge.created_iso,
    "Card Brand": charge.card_brand ?? "N/A",
    "Card Last4": charge.card_last4 ?? "N/A",
    "Refunded": String(charge.refunded),
    "Amount Refunded": String(charge.amount_refunded),
  }];
  return `## Target Charge Details\n${formatCSV(headers, rows)}`;
}

function buildRefundHistoryTable(items: RefundAnalysisItem[]): string {
  if (items.length === 0) return "## Refund History\nNo refunds found for this charge.";
  const headers = ["Refund ID", "Amount", "Currency", "Status", "Reason", "Failure Reason", "Age (days)"];
  const rows: Record<string, string>[] = items.map((r) => ({
    "Refund ID": r.id,
    "Amount": String(r.amount),
    "Currency": r.currency,
    "Status": r.status,
    "Reason": r.reason ?? "N/A",
    "Failure Reason": r.failure_reason ?? "N/A",
    "Age (days)": String(r.age_days),
  }));
  return `## Refund History\n${formatCSV(headers, rows)}`;
}

function buildDuplicateTable(candidates: DuplicateCandidate[]): string {
  if (candidates.length === 0) return "## Duplicate Detection\nNo duplicate charges detected.";
  const headers = ["Charge A", "Charge B", "Amount", "Currency", "Time Delta (s)", "Same Card", "Charge B Refunded"];
  const rows: Record<string, string>[] = candidates.map((c) => ({
    "Charge A": c.charge_a_id,
    "Charge B": c.charge_b_id,
    "Amount": String(c.amount),
    "Currency": c.currency,
    "Time Delta (s)": String(c.time_delta_seconds),
    "Same Card": String(c.is_same_card),
    "Charge B Refunded": String(c.charge_b_refunded),
  }));
  return `## Duplicate Detection\n${formatCSV(headers, rows)}`;
}

function buildHints(
  duplicateCandidates: DuplicateCandidate[],
  refundAnalysis: RefundAnalysis,
  targetCharge: TargetCharge,
  resolutionContext: ResolutionContext,
): string[] {
  const hints: string[] = [
    "Refund status values: pending=transfer in transit to bank, succeeded=funds returned to customer, failed=refund could not be processed, canceled=refund canceled before completion",
    "Stripe refunds typically take 5–10 business days to appear on the customer's statement; ACH and bank transfer refunds may take longer",
    "Duplicate detection threshold: charges with identical amount+currency within 300 seconds (5 minutes) of each other are flagged as potential duplicates",
    "Amount values are in the smallest currency unit — divide by 100 for USD, EUR, or GBP display amounts",
    "A charge with refunded=true and amount_refunded equal to amount is fully refunded; partial refunds have amount_refunded less than amount",
  ];
  if (refundAnalysis.failed_count > 0) {
    hints.push(
      `${refundAnalysis.failed_count} refund(s) in failed state — inspect failure_reason on each (common values: expired_or_canceled_card, lost_or_stolen_card, charge_for_pending_refund_disputed)`,
    );
  }
  if (refundAnalysis.stuck_refunds.length > 0) {
    hints.push(
      `${refundAnalysis.stuck_refunds.length} refund(s) pending for more than 5 days — may require Stripe support escalation if the customer's payment method account was closed`,
    );
  }
  if (duplicateCandidates.length > 0) {
    hints.push(
      `${duplicateCandidates.length} potential duplicate charge pair(s) detected within the 300-second window — verify customer intent before initiating any refund to avoid over-refunding`,
    );
  }
  if (targetCharge.refunded === true && resolutionContext.outstanding_amount === 0) {
    hints.push(
      "Charge is fully refunded (amount_refunded equals charge amount) — confirm with customer whether the refund has appeared on their statement before escalating further",
    );
  }
  return hints;
}

// ─── Handler ──────────────────────────────────────────────────────

export const opsChargeRefundResolverHandler = async (rawParams: Record<string, unknown>, ctx: ToolContext<StripeClient>): Promise<ToolResult> => {
  const p = rawParams as Record<string, unknown>;
  validateRequiredString(p, "customer_id");
  const params = rawParams as unknown as OpsChargeRefundResolverParams;

  // Step 1: Fetch c1 (list charges)
  const chargesResp = await fetchCharges(ctx, params);
  if (!chargesResp?.data) {
    throw noDataError("Charge", `customer ${params.customer_id} — Stripe returned no data array`);
  }
  const allCharges = extractChargeItems(chargesResp.data);

  // t1: empty guard — throw only when no direct charge_id is provided
  if (allCharges.length === 0 && !params.charge_id) {
    throw noDataError("Charge", `customer ${params.customer_id}`);
  }

  // t2: duplicate candidates (adaptive — only for duplicate_charge mode)
  const mode = params.mode ?? "duplicate_charge";
  const duplicateCandidates = mode === "duplicate_charge"
    ? computeDuplicateCandidates(allCharges)
    : [];

  // Resolve target charge ID for c2
  const targetChargeId = resolveTargetChargeId(params, mode, allCharges, duplicateCandidates);

  // Step 2: Fetch c2 (target charge detail)
  const chargeDetail = await fetchCharge(ctx, targetChargeId);
  const targetCharge = extractTargetCharge(chargeDetail);

  // Step 3: Fetch c3 (refunds for target charge) and compute t4
  const refundsResp = await fetchRefunds(ctx, targetCharge.id);
  if (!refundsResp?.data) {
    throw new ToolExecutionError(
      "no_data",
      "Stripe returned no refund data for the target charge.",
      "Verify the charge ID exists and has associated refund records.",
    );
  }
  const refundAnalysis = computeRefundAnalysis(refundsResp.data);

  // t5: resolution context (adaptive branch on mode)
  const resolutionContext = computeResolutionContext(mode, duplicateCandidates, targetCharge, refundAnalysis);

  // Step 4: Format output
  const budget = getTokenBudget("concise", ctx.env);
  const maxResults = getMaxResults("concise");
  const shownRefunds = refundAnalysis.data.slice(0, maxResults);
  const shownDuplicates = duplicateCandidates.slice(0, maxResults);
  const total = refundAnalysis.data.length + duplicateCandidates.length;
  const shown = shownRefunds.length + shownDuplicates.length;

  const contextLine = `Resolving ${mode} case for customer ${params.customer_id} — ${chargesResp.data.length} charge(s) scanned, ${refundAnalysis.data.length} refund(s) found on target charge`;

  const content = [
    contextLine,
    buildResolutionSummary(resolutionContext),
    buildTargetChargeTable(targetCharge),
    buildRefundHistoryTable(shownRefunds),
    buildDuplicateTable(shownDuplicates),
  ].join("\n\n");

  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, total, shown, 0);

  // Step 5: Hints
  const hints = buildHints(duplicateCandidates, refundAnalysis, targetCharge, resolutionContext);
  // N4: livemode mix warning — append if charges span live and test modes
  const livemodeWarn = livemodeMixWarning(chargesResp.data as unknown[]);
  if (livemodeWarn) hints.push(livemodeWarn);

  return { content: trimmed, hints, pagination };
};

void OpsChargeRefundResolverInput;
