import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { StripeClient } from "../../adapter/client.js";
import { SepaFlowValidatorInput } from "./schema.js";
import type {
  SepaFlowValidatorParams,
  SetupIntentDetail,
  SetupIntentSummary,
  PaymentMethodDetail,
  PaymentIntentItem,
  PmEnriched,
  ValidationResult,
} from "./types.js";
import { formatCSV } from "../../adapter/stripe-output.js";
import { enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/stripe-output.js";
import { noDataError, validateRequiredString} from "../../adapter/stripe-errors.js";

// ─── Internal list-response types ────────────────────────────────

interface SetupIntentList {
  object: string;
  data: SetupIntentSummary[];
  has_more: boolean;
}

interface PaymentIntentList {
  object: string;
  data: PaymentIntentItem[];
  has_more: boolean;
}

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchSetupIntents(
  ctx: ToolContext<StripeClient>,
  params: { customer_id: string; limit: number },
): Promise<SetupIntentList> {
  return ctx.provider.get<SetupIntentList>("/v1/setup_intents", {
    customer: params.customer_id,
    limit: String(params.limit ?? 100),
  });
}

async function fetchSetupIntentDetail(
  ctx: ToolContext<StripeClient>,
  intentId: string,
): Promise<SetupIntentDetail> {
  return ctx.provider.get<SetupIntentDetail>(`/v1/setup_intents/${intentId}`, {});
}

async function fetchPaymentMethod(
  ctx: ToolContext<StripeClient>,
  pmId: string,
): Promise<PaymentMethodDetail> {
  return ctx.provider.get<PaymentMethodDetail>(`/v1/payment_methods/${pmId}`, {});
}

async function fetchPaymentIntents(
  ctx: ToolContext<StripeClient>,
  params: { customer_id: string; limit: number },
): Promise<PaymentIntentItem[]> {
  const resp = await ctx.provider.get<PaymentIntentList>("/v1/payment_intents", {
    customer: params.customer_id,
    limit: String(params.limit ?? 100),
  });
  return resp.data;
}

// ─── Compute / Derive helpers ────────────────────────────────────

function formatTimestamp(ts: number): string {
  return new Date(ts * 1000).toISOString().replace("T", " ").slice(0, 19);
}

function computeValidation(pmEnriched: PmEnriched, linkedPIs: PaymentIntentItem[]): ValidationResult {
  const { setup_intent: si, pm_type_valid, payment_method_detail: pm } = pmEnriched;
  const status_check = si.status === "succeeded";
  const pm_type_check = pm_type_valid;
  const mandate_check = si.mandate !== null && si.mandate !== undefined;
  const off_session_check = linkedPIs.length > 0;
  const is_valid = status_check && pm_type_check && mandate_check;
  const issues: string[] = [];
  if (!status_check) {
    issues.push(`SetupIntent status is not succeeded (current: ${si.status})`);
  }
  if (!pm_type_check) {
    issues.push(`PaymentMethod type is not sepa_debit (current: ${pm?.type ?? "unknown"})`);
  }
  if (!mandate_check) {
    issues.push("No mandate reference found on SetupIntent");
  }
  if (!off_session_check) {
    issues.push("No off-session PaymentIntents found for this payment method");
  }
  return { is_valid, status_check, pm_type_check, mandate_check, off_session_check, issues };
}

function formatValidationKV(vr: ValidationResult): string {
  const c = (v: boolean) => String(v);
  return [
    `Overall Valid: ${c(vr.is_valid)}`,
    `Status Check: ${c(vr.status_check)}`,
    `PM Type Check: ${c(vr.pm_type_check)}`,
    `Mandate Check: ${c(vr.mandate_check)}`,
    `Off-Session Check: ${c(vr.off_session_check)}`,
    `Issues: ${vr.issues.length === 0 ? "none" : vr.issues.join("; ")}`,
  ].join("\n");
}

function formatPaymentMethodKV(pmEnriched: PmEnriched): string {
  const pm = pmEnriched.payment_method_detail;
  if (!pm) return "No payment method attached";
  return [
    `ID: ${pm.id}`,
    `Type: ${pm.type}`,
    `Last4: ${pmEnriched.sepa_last4 ?? "—"}`,
    `Country: ${pmEnriched.pm_country ?? "—"}`,
  ].join("\n");
}

function buildContent(
  params: SepaFlowValidatorParams,
  detail: SetupIntentDetail,
  pmEnriched: PmEnriched,
  linkedPIs: PaymentIntentItem[],
  vr: ValidationResult,
  maxResults: number,
): string {
  const ctx = `Validating SEPA mandate flow for customer ${params.customer_id} — SetupIntent ${detail.id}`;
  const siHeaders = ["ID", "Status", "Created", "Mandate Ref", "Payment Method"];
  const siRows: Record<string, string>[] = [{
    "ID": detail.id,
    "Status": detail.status,
    "Created": formatTimestamp(detail.created),
    "Mandate Ref": detail.mandate ?? "—",
    "Payment Method": detail.payment_method ?? "—",
  }];
  const piHeaders = ["ID", "Amount", "Currency", "Status", "Created"];
  const shownPIs = linkedPIs.slice(0, maxResults);
  const piRows: Record<string, string>[] = shownPIs.map(pi => ({
    "ID": pi.id,
    "Amount": String(pi.amount),
    "Currency": pi.currency.toUpperCase(),
    "Status": pi.status,
    "Created": formatTimestamp(pi.created),
  }));
  return [
    ctx,
    "",
    "## SEPA Mandate Validation Result",
    formatValidationKV(vr),
    "",
    "## Setup Intent Details",
    formatCSV(siHeaders, siRows),
    "",
    "## Payment Method",
    formatPaymentMethodKV(pmEnriched),
    "",
    "## Linked Off-Session Payments",
    piRows.length > 0 ? formatCSV(piHeaders, piRows) : "(none)",
  ].join("\n");
}

function buildHints(vr: ValidationResult, detail: SetupIntentDetail, degraded: string[]): string[] {
  const hints: string[] = [
    "SetupIntent statuses: requires_payment_method, requires_confirmation, requires_action, processing, canceled, succeeded",
    "SEPA Direct Debit requires SetupIntent status=succeeded and a non-null mandate reference before off-session charges can succeed",
    "Payment method type must be sepa_debit for SEPA mandate validation to pass",
  ];
  if (!vr.is_valid) {
    hints.push(`Validation failed: ${vr.issues.join("; ")}`);
  }
  if (!vr.off_session_check) {
    hints.push("No off-session PaymentIntents found — the mandate has not yet been used for off-session charging");
  }
  if (detail.status === "requires_action") {
    hints.push("SetupIntent is pending customer action — the bank authorization step may not be complete");
  }
  if (detail.last_setup_error) {
    hints.push(`SetupIntent has a last_setup_error: ${detail.last_setup_error.code} — ${detail.last_setup_error.message}`);
  }
  if (degraded.length > 0) {
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable`);
  }
  return hints;
}

// ─── Handler ─────────────────────────────────────────────────────

export const sepaFlowValidatorHandler = async (rawParams: Record<string, unknown>, ctx: ToolContext<StripeClient>): Promise<ToolResult> => {
  const p = rawParams as Record<string, unknown>;
  validateRequiredString(p, "customer_id");
  const params = rawParams as unknown as SepaFlowValidatorParams;

  // Step 1: c1 — List SetupIntents
  const listResp = await fetchSetupIntents(ctx, params);
  if (listResp.data.length === 0) {
    // No setup intents — return clean validation report
    const content = [
      `Validating SEPA mandate flow for customer ${params.customer_id} — no SetupIntents found`,
      "",
      "## SEPA Mandate Validation Result",
      "Overall Valid: false",
      "Status Check: false",
      "PM Type Check: false",
      "Mandate Check: false",
      "Off-Session Check: false",
      "Issues: No SetupIntents found for this customer",
      "",
      "## Setup Intent Details",
      "No SetupIntents found for this customer.",
      "",
      "## Payment Method",
      "No payment method attached.",
      "",
      "## Linked Off-Session Payments",
      "(none)",
    ].join("\n");
    const hints = [
      "No SetupIntents found for this customer. Create a SetupIntent with payment_method_types=['sepa_debit'] to start the SEPA mandate flow.",
      "SetupIntent statuses: requires_payment_method, requires_confirmation, requires_action, processing, canceled, succeeded",
      "SEPA Direct Debit requires SetupIntent status=succeeded and a non-null mandate reference before off-session charges can succeed",
    ];
    return { content, hints };
  }

  // Step 2: c2 — Get SetupIntent detail (t2: canonical object)
  const firstId = listResp.data[0]?.id;
  const intentId = params.setup_intent_id ?? firstId;
  if (!intentId) throw noDataError("SetupIntent", `customer ${params.customer_id}`);
  const detail = await fetchSetupIntentDetail(ctx, intentId);

  // Steps 3–4: c3 (conditional) + c4 in parallel via Promise.allSettled
  const pmPromise: Promise<PaymentMethodDetail | null> = detail.payment_method
    ? fetchPaymentMethod(ctx, detail.payment_method)
    : Promise.resolve(null);
  const piPromise = fetchPaymentIntents(ctx, params);
  const [r3, r4] = await Promise.allSettled([pmPromise, piPromise]);

  const pmDetail = r3.status === "fulfilled" ? r3.value : null;
  const degraded: string[] = [];
  if (r3.status === "rejected") degraded.push("PaymentMethod");
  const rawPIs = r4.status === "fulfilled" ? r4.value : [];
  if (r4.status === "rejected") degraded.push("PaymentIntent");

  // t3: enrich with payment method data
  const pmEnriched: PmEnriched = {
    setup_intent: detail,
    payment_method_detail: pmDetail,
    pm_type_valid: pmDetail !== null && pmDetail.type === "sepa_debit",
    sepa_last4: pmDetail?.sepa_debit?.last4 ?? null,
    pm_country: pmDetail?.sepa_debit?.country ?? null,
  };

  // t4: filter linked PaymentIntents, sort DESC, take up to 10
  const linkedPIs = rawPIs
    .filter(pi => pi.payment_method === detail.payment_method)
    .sort((a, b) => b.created - a.created)
    .slice(0, 10);

  // t5: compute validation verdict
  const validationResult = computeValidation(pmEnriched, linkedPIs);

  // Format output
  const budget = getTokenBudget("concise", ctx.env);
  const maxResults = getMaxResults("concise");
  const total = linkedPIs.length;
  const shown = Math.min(total, maxResults);
  const content = buildContent(params, detail, pmEnriched, linkedPIs, validationResult, maxResults);
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, total, shown, 0);

  // Hints
  const hints = buildHints(validationResult, detail, degraded);

  return { content: trimmed, hints, pagination };
};

void SepaFlowValidatorInput;
