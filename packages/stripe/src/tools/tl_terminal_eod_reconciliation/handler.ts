import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { StripeClient } from "../../adapter/client.js";
import { TerminalEodReconciliationInput } from "./schema.js";
import type {
  TerminalEodReconciliationParams,
  StripeListResponse,
  TerminalReader,
  PaymentIntentRecord,
  ChargeRecord,
  EnrichedCharge,
  DiscrepancyResult,
} from "./types.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/stripe-output.js";
import { noDataError, validateRequiredString} from "../../adapter/stripe-errors.js";

// ─── Date helpers ────────────────────────────────────────────────

function toStartOfDayUnix(date: string): number {
  return Math.floor(new Date(`${date}T00:00:00Z`).getTime() / 1000);
}

function toEndOfDayUnix(date: string): number {
  return Math.floor(new Date(`${date}T23:59:59Z`).getTime() / 1000);
}

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchTerminalReaders(
  ctx: ToolContext<StripeClient>,
  params: TerminalEodReconciliationParams,
): Promise<TerminalReader[]> {
  const resp = await ctx.provider.get<StripeListResponse<TerminalReader>>(
    "/v1/terminal/readers",
    { location: params.location_id, limit: String(params.limit ?? 100) },
  );
  return resp.data;
}

async function fetchPaymentIntents(
  ctx: ToolContext<StripeClient>,
  params: TerminalEodReconciliationParams,
): Promise<PaymentIntentRecord[]> {
  const resp = await ctx.provider.get<StripeListResponse<PaymentIntentRecord>>(
    "/v1/payment_intents",
    {
      "created[gte]": String(toStartOfDayUnix(params.date)),
      "created[lte]": String(toEndOfDayUnix(params.date)),
      limit: String(params.limit ?? 100),
    },
  );
  return resp.data;
}

async function fetchCharges(
  ctx: ToolContext<StripeClient>,
  params: TerminalEodReconciliationParams,
): Promise<ChargeRecord[]> {
  const resp = await ctx.provider.get<StripeListResponse<ChargeRecord>>(
    "/v1/charges",
    {
      "created[gte]": String(toStartOfDayUnix(params.date)),
      "created[lte]": String(toEndOfDayUnix(params.date)),
      limit: String(params.limit ?? 100),
    },
  );
  return resp.data;
}

// ─── Transform helpers ───────────────────────────────────────────

function filterTerminalCharges(charges: ChargeRecord[], currency: string): ChargeRecord[] {
  return charges.filter(
    (c) => c.payment_method_details?.type === "card_present" && c.currency === currency,
  );
}

function enrichCharges(
  terminalCharges: ChargeRecord[],
  paymentIntents: PaymentIntentRecord[],
): EnrichedCharge[] {
  const piMap = new Map(paymentIntents.map((pi) => [pi.id, pi]));
  return terminalCharges.map((c) => {
    const pi = c.payment_intent ? piMap.get(c.payment_intent) : undefined;
    return {
      ...c,
      payment_intent_status: pi?.status ?? null,
      orphan_charge: !c.payment_intent || !piMap.has(c.payment_intent),
    };
  });
}

function computeStripeTotal(enrichedCharges: EnrichedCharge[]): number {
  return enrichedCharges
    .filter((c) => c.status === "succeeded" && c.captured === true)
    .reduce((sum, c) => sum + c.amount_captured, 0);
}

function computeDiscrepancy(registerTotal: number, stripeTotalCents: number): DiscrepancyResult {
  const discrepancyCents = registerTotal - stripeTotalCents;
  let discrepancyStatus: "MATCH" | "OVER_REGISTER" | "OVER_STRIPE";
  if (Math.abs(discrepancyCents) < 50) {
    discrepancyStatus = "MATCH";
  } else if (discrepancyCents > 50) {
    discrepancyStatus = "OVER_REGISTER";
  } else {
    discrepancyStatus = "OVER_STRIPE";
  }
  return {
    discrepancy_cents: discrepancyCents,
    discrepancy_status: discrepancyStatus,
    stripe_total_cents: stripeTotalCents,
    register_total: registerTotal,
  };
}

function filterUnresolvedPIs(
  paymentIntents: PaymentIntentRecord[],
  enrichedCharges: EnrichedCharge[],
): PaymentIntentRecord[] {
  const chargedPiIds = new Set(
    enrichedCharges
      .map((c) => c.payment_intent)
      .filter((id): id is string => id !== null && id !== undefined),
  );
  return paymentIntents.filter((pi) => pi.status !== "succeeded" || !chargedPiIds.has(pi.id));
}

// ─── Format helpers ──────────────────────────────────────────────

function formatSummarySection(result: DiscrepancyResult, params: TerminalEodReconciliationParams): string {
  return [
    "## EOD Reconciliation Summary",
    `Date: ${params.date}`,
    `Location: ${params.location_id}`,
    `Stripe Total: ${result.stripe_total_cents} cents`,
    `Register Total: ${result.register_total} cents`,
    `Discrepancy: ${result.discrepancy_cents} cents`,
    `Status: ${result.discrepancy_status}`,
  ].join("\n");
}

function formatReadersSection(readers: TerminalReader[]): string {
  const headers = ["Reader ID", "Label", "Status", "Device Type", "Serial Number"];
  const rows: Record<string, string>[] = readers.map((r) => ({
    "Reader ID": r.id,
    "Label": r.label,
    "Status": r.status,
    "Device Type": r.device_type,
    "Serial Number": r.serial_number,
  }));
  return `## Terminal Readers at Location\n${formatCSV(headers, rows)}`;
}

function formatChargesSection(charges: EnrichedCharge[], maxResults: number): string {
  const headers = [
    "Charge ID", "PaymentIntent ID", "Amount (cents)", "Currency",
    "Status", "Captured", "PI Status", "Created (UTC)",
  ];
  const shown = charges.slice(0, maxResults);
  const rows: Record<string, string>[] = shown.map((c) => ({
    "Charge ID": c.id,
    "PaymentIntent ID": c.payment_intent ?? "",
    "Amount (cents)": String(c.amount),
    "Currency": c.currency,
    "Status": c.status,
    "Captured": String(c.captured),
    "PI Status": c.payment_intent_status ?? "N/A",
    "Created (UTC)": new Date(c.created * 1000).toISOString(),
  }));
  return `## Terminal Charges\n${formatCSV(headers, rows)}`;
}

function formatPIsSection(pis: PaymentIntentRecord[]): string {
  const headers = ["PaymentIntent ID", "Amount (cents)", "Currency", "Status", "Created (UTC)"];
  const rows: Record<string, string>[] = pis.map((pi) => ({
    "PaymentIntent ID": pi.id,
    "Amount (cents)": String(pi.amount),
    "Currency": pi.currency,
    "Status": pi.status,
    "Created (UTC)": new Date(pi.created * 1000).toISOString(),
  }));
  return `## Unresolved PaymentIntents\n${formatCSV(headers, rows)}`;
}

// ─── Handler ─────────────────────────────────────────────────────

export const terminalEodReconciliationHandler = async (rawParams: Record<string, unknown>, ctx: ToolContext<StripeClient>): Promise<ToolResult> => {
  const p = rawParams as Record<string, unknown>;
  validateRequiredString(p, "location_id");
  validateRequiredString(p, "date");
  const params = rawParams as unknown as TerminalEodReconciliationParams;

  // Step 1: Fetch (Tier B — 3 parallel CRITICAL calls, FAIL_FAST)
  const [r1, r2, r3] = await Promise.allSettled([
    fetchTerminalReaders(ctx, params),
    fetchPaymentIntents(ctx, params),
    fetchCharges(ctx, params),
  ]);
  if (r1.status === "rejected") throw r1.reason;
  if (r2.status === "rejected") throw r2.reason;
  if (r3.status === "rejected") throw r3.reason;

  const readers = r1.value;
  const paymentIntents = r2.value;
  const allCharges = r3.value;

  if (readers.length === 0) {
    // No readers at this location — return clean reconciliation report
    const terminalCharges = filterTerminalCharges(allCharges, params.currency);
    const enrichedCharges = enrichCharges(terminalCharges, paymentIntents);
    const stripeTotalCents = computeStripeTotal(enrichedCharges);
    const discrepancyResult = computeDiscrepancy(params.register_total, stripeTotalCents);

    const content = [
      `EOD reconciliation for location ${params.location_id} on ${params.date}: ` +
      `0 readers found — Stripe total ${discrepancyResult.stripe_total_cents} cents ` +
      `vs register ${params.register_total} cents (${discrepancyResult.discrepancy_status})`,
      "",
      formatSummarySection(discrepancyResult, params),
      "",
      "## Terminal Readers at Location",
      "No terminal readers registered at this location.",
      "",
      "## Terminal Charges",
      terminalCharges.length === 0 ? "No card-present charges found for this date." : `${terminalCharges.length} card-present charge(s) found.`,
    ].join("\n");
    const hints = [
      "No terminal readers are registered at this location. Register readers via POST /v1/terminal/readers with the location parameter.",
      "All amount fields are in the smallest currency unit (e.g., cents for USD). Divide by 100 to display in major currency units.",
    ];
    return { content, hints };
  }

  // Step 2: Transform (t1–t7)
  const terminalCharges = filterTerminalCharges(allCharges, params.currency);
  const enrichedCharges = enrichCharges(terminalCharges, paymentIntents);
  const stripeTotalCents = computeStripeTotal(enrichedCharges);
  const discrepancyResult = computeDiscrepancy(params.register_total, stripeTotalCents);
  const unresolvedPIs = filterUnresolvedPIs(paymentIntents, enrichedCharges);
  const sortedCharges = [...enrichedCharges].sort((a, b) => a.created - b.created);
  const sortedUnresolved = [...unresolvedPIs].sort((a, b) => b.amount - a.amount);

  // Step 3: Format output
  const budget = getTokenBudget("detailed", ctx.env);
  const maxResults = getMaxResults("detailed");
  const total = sortedCharges.length;

  const contextLine =
    `EOD reconciliation for location ${params.location_id} on ${params.date}: ` +
    `${total} terminal charges — Stripe total ${discrepancyResult.stripe_total_cents} cents ` +
    `vs register ${params.register_total} cents (${discrepancyResult.discrepancy_status})`;

  const content = [
    contextLine,
    formatSummarySection(discrepancyResult, params),
    formatReadersSection(readers),
    formatChargesSection(sortedCharges, maxResults),
    formatPIsSection(sortedUnresolved),
  ].join("\n\n");

  const { content: trimmed, pagination } = enforceTokenBudget(
    content, budget, total, Math.min(total, maxResults), 0,
  );

  // Step 4: Hints
  const hints: string[] = [
    "All amount fields are in the smallest currency unit (e.g., cents for USD). Divide by 100 to display in major currency units.",
    "Terminal charges are identified by payment_method_details.type = 'card_present' on the Charge object.",
    "PaymentIntent status values: requires_payment_method, requires_confirmation, requires_action, processing, requires_capture, canceled, succeeded.",
    "A discrepancy less than 50 cents in absolute value is treated as MATCH (rounding tolerance).",
    "Register total must be provided in the same smallest currency unit as Stripe charges (e.g., cents for USD, not dollars).",
  ];
  if (discrepancyResult.discrepancy_status === "OVER_REGISTER") {
    hints.push(
      `Register over-reports by ${discrepancyResult.discrepancy_cents} cents — check for voided terminal transactions not reflected in Stripe, or cash transactions included in the register total`,
    );
  }
  if (discrepancyResult.discrepancy_status === "OVER_STRIPE") {
    hints.push(
      `Stripe over-reports by ${Math.abs(discrepancyResult.discrepancy_cents)} cents — check for duplicate captures, unreversed test charges, or charges from a prior day included in this window`,
    );
  }
  if (unresolvedPIs.length > 0) {
    hints.push(
      `${unresolvedPIs.length} PaymentIntents are unresolved (status not 'succeeded') — these represent incomplete transactions that may require manual investigation or customer follow-up before store close`,
    );
  }
  if (enrichedCharges.some((c) => c.orphan_charge === true)) {
    hints.push(
      "One or more terminal charges have no matching PaymentIntent in the time window — this may indicate charges created outside the normal terminal flow or a timing boundary issue at midnight UTC",
    );
  }

  return { content: trimmed, hints, pagination };
};

void TerminalEodReconciliationInput;
