import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { StripeClient } from "../../adapter/client.js";
import { InvoiceDisputeAnalyzerInput } from "./schema.js";
import type { InvoiceDisputeAnalyzerParams } from "./types.js";
import type {
  DisputedInvoice,
  DisputedInvoiceEnriched,
  InvoiceListItem,
  CustomerProfile,
  CreditNoteItem,
  CreditNoteDetailResponse,
  InvoiceApiResponse,
  InvoiceListApiResponse,
  CreditNoteListApiResponse,
  DisputeVerdict,
  LineItem,
} from "./types.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/stripe-output.js";
import { noDataError, validateRequiredString} from "../../adapter/stripe-errors.js";

// ─── Display helpers ──────────────────────────────────────────────

function formatDate(ts: number | null): string {
  if (ts === null) return "—";
  return new Date(ts * 1000).toISOString().split("T")[0] ?? "—";
}

function formatAmount(cents: number, currency: string): string {
  return `${(cents / 100).toFixed(2)} ${currency.toUpperCase()}`;
}

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchDisputedInvoice(
  ctx: ToolContext<StripeClient>,
  invoiceId: string,
): Promise<InvoiceApiResponse> {
  return ctx.provider.get<InvoiceApiResponse>(`/v1/invoices/${invoiceId}`, {});
}

async function fetchCustomerInvoices(
  ctx: ToolContext<StripeClient>,
  params: InvoiceDisputeAnalyzerParams,
): Promise<InvoiceListApiResponse> {
  const lookbackDays = params.lookback_days ?? 90;
  const invoiceListLimit = params.invoice_list_limit ?? 20;
  const createdGte = Math.floor(Date.now() / 1000 - lookbackDays * 86400);
  return ctx.provider.get<InvoiceListApiResponse>("/v1/invoices", {
    customer: params.customer_id,
    limit: String(invoiceListLimit),
    "created[gte]": String(createdGte),
  });
}

async function fetchCustomer(
  ctx: ToolContext<StripeClient>,
  customerId: string,
): Promise<CustomerProfile> {
  return ctx.provider.get<CustomerProfile>(`/v1/customers/${customerId}`, {});
}

async function fetchCreditNotes(
  ctx: ToolContext<StripeClient>,
  invoiceId: string,
): Promise<CreditNoteListApiResponse> {
  return ctx.provider.get<CreditNoteListApiResponse>("/v1/credit_notes", {
    invoice: invoiceId,
    limit: "10",
  });
}

async function fetchCreditNoteDetail(
  ctx: ToolContext<StripeClient>,
  id: string,
): Promise<CreditNoteDetailResponse> {
  return ctx.provider.get<CreditNoteDetailResponse>(`/v1/credit_notes/${id}`, {});
}

// ─── Extract / Compute helpers ────────────────────────────────────

function extractDisputedInvoice(raw: InvoiceApiResponse): DisputedInvoice {
  return {
    id: raw.id,
    status: raw.status,
    number: raw.number,
    currency: raw.currency,
    amount_due: raw.amount_due,
    amount_paid: raw.amount_paid,
    amount_remaining: raw.amount_remaining,
    total: raw.total,
    subtotal: raw.subtotal,
    tax: raw.tax,
    created: raw.created,
    due_date: raw.due_date ?? null,
    period_start: raw.period_start,
    period_end: raw.period_end,
    subscription: raw.subscription ?? null,
    hosted_invoice_url: raw.hosted_invoice_url ?? null,
    line_items: raw.lines.data.map((l): LineItem => ({
      id: l.id,
      description: l.description,
      amount: l.amount,
      quantity: l.quantity,
      price_id: l.price?.id ?? null,
      unit_amount: l.price?.unit_amount ?? null,
    })),
  };
}

function computeSimilarInvoices(
  invoices: InvoiceListItem[],
  disputed: DisputedInvoice,
  params: InvoiceDisputeAnalyzerParams,
): InvoiceListItem[] {
  const maxDelta = params.lookback_days * 86400;
  return invoices
    .filter(
      (e) =>
        e.id !== params.invoice_id &&
        e.amount_due === disputed.amount_due &&
        e.currency === disputed.currency &&
        Math.abs(e.created - disputed.created) <= maxDelta,
    )
    .sort(
      (a, b) =>
        Math.abs(a.created - disputed.created) -
        Math.abs(b.created - disputed.created),
    );
}

function computeVerdict(
  disputed: DisputedInvoice,
  similar: InvoiceListItem[],
  totalCredited: number,
): DisputeVerdict {
  const duplicate_status = similar.length > 0 ? "LIKELY_DUPLICATE" : "NO_DUPLICATE_FOUND";
  const duplicate_invoice_ids = similar.map((i) => i.id);

  let credit_status: string;
  if (totalCredited >= disputed.amount_due && disputed.amount_due > 0) {
    credit_status = "FULLY_CREDITED";
  } else if (totalCredited > 0) {
    credit_status = "PARTIALLY_CREDITED";
  } else {
    credit_status = "NO_CREDIT_APPLIED";
  }

  let recommended_action: string;
  if (duplicate_status === "LIKELY_DUPLICATE" && credit_status === "NO_CREDIT_APPLIED") {
    recommended_action = "ISSUE_CREDIT_NOTE_FOR_DUPLICATE";
  } else if (credit_status === "FULLY_CREDITED") {
    recommended_action = "DISPUTE_RESOLVED_BY_CREDIT";
  } else if (duplicate_status === "NO_DUPLICATE_FOUND" && credit_status === "NO_CREDIT_APPLIED") {
    recommended_action = "ESCALATE_MANUAL_REVIEW";
  } else {
    recommended_action = "REVIEW_PARTIAL_CREDIT";
  }

  return { duplicate_status, duplicate_invoice_ids, credit_status, recommended_action };
}

// ─── Section builders ─────────────────────────────────────────────

function buildOverviewSection(enriched: DisputedInvoiceEnriched): string {
  const customerInfo = enriched.customer_lookup_failed
    ? "lookup failed"
    : `${enriched.customer_name ?? "—"} (${enriched.customer_email ?? "—"})`;
  const lines = [
    `## Dispute Overview`,
    `Invoice ID: ${enriched.id}`,
    `Number: ${enriched.number}`,
    `Status: ${enriched.status}`,
    `Currency: ${enriched.currency.toUpperCase()}`,
    `Amount Due: ${formatAmount(enriched.amount_due, enriched.currency)}`,
    `Amount Paid: ${formatAmount(enriched.amount_paid, enriched.currency)}`,
    `Amount Remaining: ${formatAmount(enriched.amount_remaining, enriched.currency)}`,
    `Created: ${formatDate(enriched.created)}`,
    `Due Date: ${formatDate(enriched.due_date)}`,
    `Period: ${formatDate(enriched.period_start)} — ${formatDate(enriched.period_end)}`,
    `Subscription: ${enriched.subscription ?? "—"}`,
    `Customer: ${customerInfo}`,
  ];
  if (!enriched.customer_lookup_failed && enriched.customer_balance_cents !== null) {
    const balanceCurrency = enriched.customer_currency ?? enriched.currency;
    lines.push(`Customer Balance: ${formatAmount(enriched.customer_balance_cents, balanceCurrency)}`);
  }
  return lines.join("\n");
}

function buildLineItemsSection(disputed: DisputedInvoice): string {
  if (disputed.line_items.length === 0) {
    return "## Disputed Invoice Details\nNo line items found.";
  }
  const headers = ["Line Item", "Description", "Qty", "Unit Amount", "Line Total"];
  const rows: Record<string, string>[] = disputed.line_items.map((l) => ({
    "Line Item": l.id,
    "Description": l.description,
    "Qty": String(l.quantity),
    "Unit Amount": l.unit_amount !== null ? formatAmount(l.unit_amount, disputed.currency) : "—",
    "Line Total": formatAmount(l.amount, disputed.currency),
  }));
  return `## Disputed Invoice Details\n${formatCSV(headers, rows)}`;
}

function buildSimilarInvoicesSection(similar: InvoiceListItem[]): string {
  if (similar.length === 0) {
    return "## Similar Invoices (Duplicate Candidates)\nNo similar invoices found within lookback window.";
  }
  const headers = [
    "Invoice ID", "Number", "Status", "Amount Due",
    "Created", "Period Start", "Period End", "Subscription",
  ];
  const rows: Record<string, string>[] = similar.map((inv) => ({
    "Invoice ID": inv.id,
    "Number": inv.number,
    "Status": inv.status,
    "Amount Due": formatAmount(inv.amount_due, inv.currency),
    "Created": formatDate(inv.created),
    "Period Start": formatDate(inv.period_start),
    "Period End": formatDate(inv.period_end),
    "Subscription": inv.subscription ?? "—",
  }));
  return `## Similar Invoices (Duplicate Candidates)\n${formatCSV(headers, rows)}`;
}

function buildCreditChainSection(
  creditNotes: CreditNoteItem[],
  totalCredited: number,
  coveragePct: number,
  hasLineDetail: boolean,
): string {
  if (creditNotes.length === 0) {
    return "## Credit Note Chain\nNo credit notes applied to this invoice.";
  }
  const headers = ["Credit Note ID", "Status", "Reason", "Amount Credited", "Created", "Memo"];
  const rows: Record<string, string>[] = creditNotes.map((cn) => ({
    "Credit Note ID": cn.id,
    "Status": cn.status,
    "Reason": cn.reason ?? "—",
    "Amount Credited": formatAmount(cn.amount, cn.currency),
    "Created": formatDate(cn.created),
    "Memo": cn.memo ?? "—",
  }));
  const currency = creditNotes[0]?.currency ?? "usd";
  const summary = `Total credited: ${formatAmount(totalCredited, currency)} (${coveragePct}% coverage)`;
  let result = `## Credit Note Chain\n${formatCSV(headers, rows)}\n${summary}`;
  if (hasLineDetail) {
    result += "\nLine item detail available for the most recent credit note.";
  }
  return result;
}

function buildVerdictSection(verdict: DisputeVerdict): string {
  const dupIds =
    verdict.duplicate_invoice_ids.length > 0
      ? verdict.duplicate_invoice_ids.join(", ")
      : "none";
  return [
    `## Dispute Verdict`,
    `Duplicate Status: ${verdict.duplicate_status}`,
    `Duplicate Invoice IDs: ${dupIds}`,
    `Credit Status: ${verdict.credit_status}`,
    `Recommended Action: ${verdict.recommended_action}`,
  ].join("\n");
}

// ─── Hints builder ────────────────────────────────────────────────

function buildHints(
  verdict: DisputeVerdict,
  invoice: DisputedInvoice,
  creditNotes: CreditNoteItem[],
  totalCredited: number,
  hasMore: boolean,
  params: InvoiceDisputeAnalyzerParams,
  degraded: string[],
): string[] {
  const hints: string[] = [
    "Invoice amounts are in the smallest currency unit (e.g., cents for USD). Divide by 100 to display in major units.",
    "Invoice status values: draft, open, paid, uncollectible, void.",
    "CreditNote reason values: duplicate, fraudulent, order_change, product_unsatisfactory.",
    "CreditNote status values: issued, void.",
    "Duplicate detection compares amount_due and currency only — same subscription and overlapping billing period strengthens the case.",
  ];

  if (verdict.duplicate_status === "LIKELY_DUPLICATE") {
    hints.push(
      `${verdict.duplicate_invoice_ids.length} invoice(s) with identical amount and currency found within the lookback window — potential duplicate charge detected.`,
    );
  }

  if (verdict.credit_status === "FULLY_CREDITED") {
    const creditedAmt = (totalCredited / 100).toFixed(2);
    hints.push(
      `Disputed invoice is fully covered by credit notes (${creditedAmt} ${invoice.currency.toUpperCase()}). Dispute may already be resolved — confirm with customer.`,
    );
  }

  if (verdict.credit_status === "PARTIALLY_CREDITED") {
    const creditedAmt = (totalCredited / 100).toFixed(2);
    const dueAmt = (invoice.amount_due / 100).toFixed(2);
    const remainingAmt = ((invoice.amount_due - totalCredited) / 100).toFixed(2);
    hints.push(
      `Partial credit of ${creditedAmt} ${invoice.currency.toUpperCase()} applied against ${dueAmt} ${invoice.currency.toUpperCase()} due — remaining balance ${remainingAmt} ${invoice.currency.toUpperCase()} still outstanding.`,
    );
  }

  if (hasMore) {
    hints.push(
      `More invoices exist beyond the ${params.invoice_list_limit} fetched. Increase invoice_list_limit or narrow lookback_days for a more complete duplicate scan.`,
    );
  }

  if (invoice.status === "paid" && verdict.duplicate_status === "LIKELY_DUPLICATE") {
    hints.push(
      "Disputed invoice is already in 'paid' status. If a duplicate charge is confirmed, a credit note or refund is the appropriate resolution path.",
    );
  }

  void creditNotes;

  if (degraded.length > 0) {
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable.`);
  }

  return hints;
}

// ─── Handler ─────────────────────────────────────────────────────

export const invoiceDisputeAnalyzerHandler = async (rawParams: Record<string, unknown>, ctx: ToolContext<StripeClient>): Promise<ToolResult> => {
  const p = rawParams as Record<string, unknown>;
  validateRequiredString(p, "invoice_id");
  validateRequiredString(p, "customer_id");
  const params = rawParams as unknown as InvoiceDisputeAnalyzerParams;

  // Step 1: Fetch (parallel — c1, c2, c3, c4)
  const [r1, r2, r3, r4] = await Promise.allSettled([
    fetchDisputedInvoice(ctx, params.invoice_id),
    fetchCustomerInvoices(ctx, params),
    fetchCustomer(ctx, params.customer_id),
    fetchCreditNotes(ctx, params.invoice_id),
  ]);

  // CRITICAL checks
  if (r1.status === "rejected") throw noDataError("Invoice", `invoice_id ${params.invoice_id}`);
  if (r2.status === "rejected") throw noDataError("Invoice", `customer invoices for ${params.customer_id}`);

  const invoice = r1.value;
  const invoiceList = r2.value;
  const customer: CustomerProfile | null = r3.status === "fulfilled" ? r3.value : null;
  const creditNoteList: CreditNoteListApiResponse =
    r4.status === "fulfilled" ? r4.value : { data: [], has_more: false };

  const degraded: string[] = [];
  if (r3.status === "rejected") degraded.push("Customer");
  if (r4.status === "rejected") degraded.push("CreditNote");

  // Step 2: Fetch c5 (conditional — OPTIONAL, depends on c4)
  let creditNoteDetail: CreditNoteDetailResponse | null = null;
  if (creditNoteList.data.length > 0 && creditNoteList.data[0]) {
    try {
      creditNoteDetail = await fetchCreditNoteDetail(ctx, creditNoteList.data[0].id);
    } catch {
      // OPTIONAL — skip silently
    }
  }

  // Step 3: Transform
  const disputed = extractDisputedInvoice(invoice);
  const similar = computeSimilarInvoices(invoiceList.data, disputed, params);
  const enriched: DisputedInvoiceEnriched = {
    ...disputed,
    customer_email: customer?.email ?? null,
    customer_name: customer?.name ?? null,
    customer_balance_cents: customer?.balance ?? null,
    customer_currency: customer?.currency ?? null,
    customer_lookup_failed: r3.status === "rejected",
  };
  const totalCredited = creditNoteList.data.reduce((sum, cn) => sum + cn.amount, 0);
  const coveragePct =
    disputed.amount_due === 0
      ? 0
      : Math.round((totalCredited / disputed.amount_due) * 100 * 100) / 100;
  const verdict = computeVerdict(disputed, similar, totalCredited);
  const hasLineDetail = creditNoteDetail !== null;

  // Step 4: Format output
  const budget = getTokenBudget("detailed", ctx.env);
  const maxResults = getMaxResults("detailed");
  const shownSimilar = similar.slice(0, maxResults);
  const shownCredits = creditNoteList.data.slice(0, maxResults);
  const total = similar.length + creditNoteList.data.length + disputed.line_items.length;
  const shown = shownSimilar.length + shownCredits.length + disputed.line_items.length;

  const contextLine =
    `Dispute analysis for invoice ${params.invoice_id} — customer ${params.customer_id}` +
    ` — ${similar.length} similar invoice(s) found, ${creditNoteList.data.length} credit note(s) applied`;
  const sections = [
    buildOverviewSection(enriched),
    buildLineItemsSection(disputed),
    buildSimilarInvoicesSection(shownSimilar),
    buildCreditChainSection(shownCredits, totalCredited, coveragePct, hasLineDetail),
    buildVerdictSection(verdict),
  ];
  const content = `${contextLine}\n\n${sections.join("\n\n")}`;
  const { content: trimmed, pagination } = enforceTokenBudget(
    content, budget, Math.max(total, 1), Math.max(shown, 1), 0,
  );

  // Step 5: Hints
  const hints = buildHints(
    verdict, disputed, creditNoteList.data, totalCredited,
    invoiceList.has_more, params, degraded,
  );

  return { content: trimmed, hints, pagination };
};

void InvoiceDisputeAnalyzerInput;
