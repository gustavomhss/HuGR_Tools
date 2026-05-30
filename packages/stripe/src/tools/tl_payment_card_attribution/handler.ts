import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { StripeClient } from "../../adapter/client.js";
import { PaymentCardAttributionInput } from "./schema.js";
import type { PaymentCardAttributionParams } from "./types.js";
import type {
  ChargeListResponse,
  ChargeDetailResponse,
  PaymentMethodListResponse,
  PaymentMethodItem,
  ChargeCore,
  TimelineVerdict,
  ContextCharge,
} from "./types.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults, livemodeMixWarning } from "../../adapter/stripe-output.js";
import { noDataError, validateRequiredString} from "../../adapter/stripe-errors.js";

// ─── Fetch helpers ────────────────────────────────────────────

async function fetchChargeList(
  ctx: ToolContext<StripeClient>,
  params: { customer_id: string; limit: number },
): Promise<ChargeListResponse> {
  return ctx.provider.get<ChargeListResponse>("/v1/charges", {
    customer: params.customer_id,
    limit: String(params.limit ?? 100),
  });
}

async function fetchChargeDetail(
  ctx: ToolContext<StripeClient>,
  params: { charge_id: string },
): Promise<ChargeDetailResponse> {
  return ctx.provider.get<ChargeDetailResponse>(`/v1/charges/${params.charge_id}`);
}

async function fetchCustomerPaymentMethods(
  ctx: ToolContext<StripeClient>,
  params: { customer_id: string },
): Promise<PaymentMethodListResponse> {
  return ctx.provider.get<PaymentMethodListResponse>(
    `/v1/customers/${params.customer_id}/payment_methods`,
    { type: "card" },
  );
}

async function fetchPaymentMethodDetail(
  ctx: ToolContext<StripeClient>,
  paymentMethodId: string,
): Promise<PaymentMethodItem> {
  return ctx.provider.get<PaymentMethodItem>(`/v1/payment_methods/${paymentMethodId}`);
}

// ─── Compute helpers ──────────────────────────────────────────

function computeVerdict(
  chargeCore: ChargeCore,
  pmHistory: PaymentMethodItem[],
  chargedPm: PaymentMethodItem,
  cardUpdateTimestamp: number | undefined | null,
): TimelineVerdict {
  const charge_ts = chargeCore.created;
  const card_attached_ts = chargedPm.created;
  const newer_cards_at_charge_time = pmHistory.filter(
    (pm) => pm.created > chargedPm.created && pm.created <= charge_ts,
  ).length;
  let verdict: string;
  if (cardUpdateTimestamp != null) {
    verdict = charge_ts < cardUpdateTimestamp ? "PRE_UPDATE_CHARGE" : "POST_UPDATE_CHARGE";
  } else {
    verdict = newer_cards_at_charge_time > 0 ? "STALE_CARD_CHARGED" : "CORRECT_CARD_FOR_TIME";
  }
  return {
    verdict,
    charge_ts,
    card_attached_ts,
    delta_seconds: charge_ts - card_attached_ts,
    newer_cards_at_charge_time,
    card_update_timestamp: cardUpdateTimestamp ?? null,
  };
}

function deriveContextCharges(
  chargeListResp: ChargeListResponse | null,
  chargeCore: ChargeCore,
): ContextCharge[] {
  if (!chargeListResp || chargeListResp.data.length === 0) return [];
  return chargeListResp.data.map((c) => ({
    id: c.id,
    amount: c.amount,
    currency: c.currency,
    status: c.status,
    created: c.created,
    payment_method: c.payment_method,
    is_disputed: c.id === chargeCore.id,
  }));
}

// ─── Format helpers ───────────────────────────────────────────

function buildVerdictSection(v: TimelineVerdict): string {
  const lines = [
    "## Timeline Verdict",
    `Verdict: ${v.verdict}`,
    `Charge Timestamp: ${v.charge_ts}`,
    `Card Attached At: ${v.card_attached_ts}`,
    `Delta Seconds: ${v.delta_seconds}`,
    `Newer Cards At Charge Time: ${v.newer_cards_at_charge_time}`,
  ];
  if (v.card_update_timestamp != null) {
    lines.push(`Card Update Timestamp: ${v.card_update_timestamp}`);
  }
  return lines.join("\n");
}

function buildCardSection(pm: PaymentMethodItem): string {
  return [
    "## Charged Card Details",
    `Payment Method ID: ${pm.id}`,
    `Brand: ${pm.card.brand}`,
    `Last 4: ${pm.card.last4}`,
    `Expiry: ${pm.card.exp_month}/${pm.card.exp_year}`,
    `Fingerprint: ${pm.card.fingerprint}`,
    `Attached At (Unix): ${pm.created}`,
  ].join("\n");
}

function buildCardHistorySection(pmHistory: PaymentMethodItem[], chargedPm: PaymentMethodItem): string {
  const headers = ["Payment Method ID", "Brand", "Last 4", "Expiry", "Attached At (Unix)", "Newer Than Charged Card"];
  const rows: Record<string, string>[] = pmHistory.map((pm) => ({
    "Payment Method ID": pm.id,
    "Brand": pm.card.brand,
    "Last 4": pm.card.last4,
    "Expiry": `${pm.card.exp_month}/${pm.card.exp_year}`,
    "Attached At (Unix)": String(pm.created),
    "Newer Than Charged Card": pm.created > chargedPm.created ? "Yes" : "No",
  }));
  return `## Customer Card History\n${formatCSV(headers, rows)}`;
}

function buildChargesSection(charges: ContextCharge[], maxResults: number): string {
  if (charges.length === 0) return "## Recent Charges Context\nNo recent charges available.";
  const shown = charges.slice(0, maxResults);
  const headers = ["Charge ID", "Amount", "Currency", "Status", "Created (Unix)", "Payment Method", "Disputed"];
  const rows: Record<string, string>[] = shown.map((c) => ({
    "Charge ID": c.id,
    "Amount": String(c.amount),
    "Currency": c.currency,
    "Status": c.status,
    "Created (Unix)": String(c.created),
    "Payment Method": c.payment_method,
    "Disputed": c.is_disputed ? "Yes" : "No",
  }));
  return `## Recent Charges Context\n${formatCSV(headers, rows)}`;
}

function buildHints(verdict: TimelineVerdict, degraded: string[]): string[] {
  const hints: string[] = [
    "All created timestamps are Unix epoch seconds (UTC). Use new Date(ts * 1000) to convert to human-readable date.",
    "PaymentMethod.created reflects when the card was attached to the customer account in Stripe, not when the physical card was issued or when billing details were last updated in-place.",
    "Verdict PRE_UPDATE_CHARGE means the charge timestamp precedes the provided card_update_timestamp — the charge occurred before the reported update event.",
    "Verdict STALE_CARD_CHARGED means at least one newer card was already attached to the customer account when this charge was processed.",
  ];
  if (verdict.verdict === "PRE_UPDATE_CHARGE") {
    hints.push("Charge occurred BEFORE the reported card update timestamp. Customer's claim that an old card was charged may be temporally inconsistent — the charge predates their reported update.");
  } else if (verdict.verdict === "POST_UPDATE_CHARGE") {
    hints.push("Charge occurred AFTER the reported card update timestamp. Verify whether the old card remained as the customer's default payment method after the update was made.");
  } else if (verdict.verdict === "STALE_CARD_CHARGED") {
    hints.push(`${verdict.newer_cards_at_charge_time} newer card(s) were already attached to this customer when the charge was processed. The charged card was not the most recently added card on the account.`);
  } else if (verdict.verdict === "CORRECT_CARD_FOR_TIME") {
    hints.push("The charged card was the most recently attached card at the time of the charge. No card staleness detected — the correct card was used based on attachment order.");
  }
  if (degraded.length > 0) {
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable`);
  }
  return hints;
}

// ─── Handler ─────────────────────────────────────────────────

export const paymentCardAttributionHandler = async (rawParams: Record<string, unknown>, ctx: ToolContext<StripeClient>): Promise<ToolResult> => {
  const p = rawParams as Record<string, unknown>;
  validateRequiredString(p, "customer_id");
  validateRequiredString(p, "charge_id");
  const params = rawParams as unknown as PaymentCardAttributionParams;

  // Step 1: Fetch c1, c2, c3 in parallel (c4 depends on c2)
  const [r1, r2, r3] = await Promise.allSettled([
    fetchChargeList(ctx, { customer_id: params.customer_id, limit: params.limit }),
    fetchChargeDetail(ctx, { charge_id: params.charge_id }),
    fetchCustomerPaymentMethods(ctx, { customer_id: params.customer_id }),
  ]);

  // c2 and c3 are CRITICAL — propagate failure
  if (r2.status === "rejected") throw r2.reason;
  if (r3.status === "rejected") throw r3.reason;

  const chargeDetailResp = r2.value;
  const pmListResp = r3.value;

  // c1 is ENRICHMENT — degrade gracefully
  const chargeListResp = r1.status === "fulfilled" ? r1.value : null;
  const degraded: string[] = [];
  if (r1.status === "rejected") degraded.push("Charge List");

  // Guard: payment_method must be present to invoke c4
  if (!chargeDetailResp.payment_method) {
    throw noDataError("PaymentMethod", `charge ${params.charge_id}`);
  }

  // Step 2: Fetch c4 (depends on c2)
  const chargedPm = await fetchPaymentMethodDetail(ctx, chargeDetailResp.payment_method);

  // Step 3: Transform
  const chargeCore: ChargeCore = {
    id: chargeDetailResp.id,
    created: chargeDetailResp.created,
    amount: chargeDetailResp.amount,
    currency: chargeDetailResp.currency,
    status: chargeDetailResp.status,
    payment_method: chargeDetailResp.payment_method,
  };

  const pmHistory = [...pmListResp.data].sort((a, b) => a.created - b.created);
  const verdict = computeVerdict(chargeCore, pmHistory, chargedPm, params.card_update_timestamp);
  const contextCharges = deriveContextCharges(chargeListResp, chargeCore);

  // Step 4: Format output
  const budget = getTokenBudget("concise", ctx.env);
  const maxResults = getMaxResults("concise");

  const contextLine = `Card attribution for customer ${params.customer_id} — charge ${params.charge_id} (${chargeCore.amount} ${chargeCore.currency}) processed at Unix ${chargeCore.created}`;
  const content = [
    contextLine,
    buildVerdictSection(verdict),
    buildCardSection(chargedPm),
    buildCardHistorySection(pmHistory, chargedPm),
    buildChargesSection(contextCharges, maxResults),
  ].join("\n\n");

  const total = Math.max(pmHistory.length, contextCharges.length);
  const shown = Math.max(pmHistory.length, Math.min(contextCharges.length, maxResults));
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, total, shown, 0);

  // Step 5: Hints
  const baseHints = buildHints(verdict, degraded);
  const livemodeWarn = livemodeMixWarning(chargeListResp ? (chargeListResp.data as unknown[]) : []);
  const hints = livemodeWarn ? [...baseHints, livemodeWarn] : baseHints;

  return { content: trimmed, hints, pagination };
};

void PaymentCardAttributionInput;
