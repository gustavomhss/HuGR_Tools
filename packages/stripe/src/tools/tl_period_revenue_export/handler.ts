import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { StripeClient } from "../../adapter/client.js";
import { PeriodRevenueExportInput } from "./schema.js";
import type {
  PeriodRevenueExportParams,
  StripeListResponse,
  InvoiceRecord,
  CreditNoteRecord,
  InvoiceWithCredits,
  RevenueAggregate,
  TaxSettings,
  TaxRateDetail,
  TaxEnrichedInvoice,
  TaxBreakdownRow,
  LedgerRow,
} from "./types.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/stripe-output.js";
import { validateRequiredString, validationError, noDataError } from "../../adapter/stripe-errors.js";
import { sanitizeForOutput } from "../../adapter/stripe-errors.js";

const VALID_MODES = ["reconciliation", "tax_audit"] as const;

// ─── Fetch helpers ────────────────────────────────────────────────

async function fetchInvoices(
  ctx: ToolContext<StripeClient>,
  params: PeriodRevenueExportParams,
): Promise<StripeListResponse<InvoiceRecord>> {
  const q: Record<string, string> = {
    "created[gte]": String(params.period_start),
    "created[lte]": String(params.period_end),
    "status": params.status ?? "paid",
    "limit": String(params.limit ?? 100),
  };
  if (params.currency) q["currency"] = params.currency;
  if (params.starting_after) q["starting_after"] = params.starting_after;
  if (params.ending_before) q["ending_before"] = params.ending_before;
  return ctx.provider.get<StripeListResponse<InvoiceRecord>>("/v1/invoices", q);
}

async function fetchCreditNotes(
  ctx: ToolContext<StripeClient>,
  params: PeriodRevenueExportParams,
): Promise<StripeListResponse<CreditNoteRecord>> {
  const q: Record<string, string> = {
    "created[gte]": String(params.period_start),
    "created[lte]": String(params.period_end),
    "limit": String(params.limit ?? 100),
  };
  return ctx.provider.get<StripeListResponse<CreditNoteRecord>>("/v1/credit_notes", q);
}

async function fetchTaxSettings(ctx: ToolContext<StripeClient>): Promise<TaxSettings> {
  return ctx.provider.get<TaxSettings>("/v1/tax/settings", {});
}

async function fetchTaxRate(ctx: ToolContext<StripeClient>, taxRateId: string): Promise<TaxRateDetail> {
  return ctx.provider.get<TaxRateDetail>(`/v1/tax_rates/${taxRateId}`, {});
}

// ─── Tax data composite fetch ─────────────────────────────────────

interface TaxDataResult {
  taxSettings: TaxSettings | null;
  taxRate: TaxRateDetail | null;
  degraded: string[];
}

async function fetchTaxData(ctx: ToolContext<StripeClient>, invoices: InvoiceRecord[]): Promise<TaxDataResult> {
  const firstTaxRateId = invoices[0]?.default_tax_rates?.[0]?.id;
  const taxDegraded: string[] = [];
  const settingsP = fetchTaxSettings(ctx);
  const rateP = firstTaxRateId
    ? fetchTaxRate(ctx, firstTaxRateId)
    : Promise.resolve<TaxRateDetail | null>(null);
  const [r3, r4] = await Promise.allSettled([settingsP, rateP]);
  const taxSettings = r3.status === "fulfilled" ? r3.value : null;
  if (r3.status === "rejected") taxDegraded.push("Tax");
  const taxRate = r4.status === "fulfilled" ? r4.value : null;
  if (r4.status === "rejected") taxDegraded.push("TaxRate");
  return { taxSettings, taxRate, degraded: taxDegraded };
}

// ─── Transformation helpers ───────────────────────────────────────

function joinCreditNotes(invoices: InvoiceRecord[], creditNotes: CreditNoteRecord[]): InvoiceWithCredits[] {
  return invoices.map(inv => ({
    ...inv,
    _creditNotes: creditNotes.filter(cn => cn.invoice === inv.id),
  }));
}

function computeRevenueAggregates(invoicesWithCredits: InvoiceWithCredits[]): RevenueAggregate[] {
  const byKey = new Map<string, RevenueAggregate>();
  for (const inv of invoicesWithCredits) {
    const cur = inv.currency;
    if (!byKey.has(cur)) {
      byKey.set(cur, { currency: cur, period_gross: 0, period_credits: 0, net_revenue: 0, invoice_count: 0, credit_note_count: 0 });
    }
    const agg = byKey.get(cur)!;
    agg.period_gross += inv.amount_paid;
    agg.invoice_count += 1;
    for (const cn of inv._creditNotes) {
      agg.period_credits += cn.amount;
      agg.credit_note_count += 1;
    }
  }
  for (const agg of byKey.values()) {
    agg.net_revenue = agg.period_gross - agg.period_credits;
  }
  return Array.from(byKey.values());
}

function sortInvoiceLedger(invoicesWithCredits: InvoiceWithCredits[]): LedgerRow[] {
  return [...invoicesWithCredits]
    .sort((a, b) => b.created - a.created)
    .map(inv => {
      const creditSum = inv._creditNotes.reduce((s, cn) => s + cn.amount, 0);
      return {
        id: inv.id,
        customer: inv.customer,
        currency: inv.currency,
        amount_paid: inv.amount_paid,
        net_invoice_amount: inv.amount_paid - creditSum,
        tax: inv.tax ?? 0,
        created: new Date(inv.created * 1000).toISOString().split("T")[0] ?? "",
        status: inv.status,
        subscription: inv.subscription,
        credit_note_ids: inv._creditNotes.map(cn => cn.id),
      };
    });
}

function enrichWithTax(
  invoicesWithCredits: InvoiceWithCredits[],
  taxSettings: TaxSettings | null,
  taxRate: TaxRateDetail | null,
): TaxEnrichedInvoice[] {
  return invoicesWithCredits.map(inv => {
    const taxAmountCents = inv.tax ?? 0;
    const taxRateId = inv.default_tax_rates[0]?.id ?? null;
    let displayName: string | null = null;
    let percentage: number | null = null;
    let taxType: string | null = null;
    if (taxRate && taxRateId && taxRate.id === taxRateId) {
      displayName = taxRate.display_name;
      percentage = taxRate.percentage;
      taxType = taxRate.tax_type;
    }
    void taxSettings;
    return { ...inv, tax_amount_cents: taxAmountCents, tax_rate_id: taxRateId, tax_rate_display_name: displayName, tax_rate_percentage: percentage, tax_type: taxType };
  });
}

function groupByTaxRate(taxEnriched: TaxEnrichedInvoice[]): TaxBreakdownRow[] {
  const byRate = new Map<string, TaxBreakdownRow>();
  for (const inv of taxEnriched) {
    const key = inv.tax_rate_id ?? "unrated";
    if (!byRate.has(key)) {
      byRate.set(key, {
        tax_rate_id: key,
        tax_rate_display_name: inv.tax_rate_display_name,
        tax_rate_percentage: inv.tax_rate_percentage,
        tax_type: inv.tax_type,
        invoice_count: 0,
        total_taxable_amount: 0,
        total_tax_collected: 0,
      });
    }
    const row = byRate.get(key)!;
    row.invoice_count += 1;
    row.total_taxable_amount += inv.amount_paid - inv.tax_amount_cents;
    row.total_tax_collected += inv.tax_amount_cents;
  }
  return Array.from(byRate.values()).sort((a, b) => b.total_tax_collected - a.total_tax_collected);
}

// ─── Section builders ─────────────────────────────────────────────

function buildSummarySection(revenueAggregates: RevenueAggregate[]): string {
  if (revenueAggregates.length === 0) return "No revenue data.";
  return revenueAggregates.map(a => [
    `Currency: ${a.currency.toUpperCase()}`,
    `  Period Gross: ${a.period_gross}`,
    `  Period Credits: ${a.period_credits}`,
    `  Net Revenue: ${a.net_revenue}`,
    `  Invoice Count: ${a.invoice_count}`,
    `  Credit Note Count: ${a.credit_note_count}`,
  ].join("\n")).join("\n\n");
}

function buildInvoiceLedgerSection(rows: LedgerRow[], maxResults: number): string {
  if (rows.length === 0) return "No invoices.";
  const shown = rows.slice(0, maxResults);
  const headers = ["Invoice ID", "Customer", "Currency", "Gross Amount (cents)", "Credit Notes", "Net Amount (cents)", "Tax (cents)", "Status", "Date"];
  const csvRows: Record<string, string>[] = shown.map(r => ({
    "Invoice ID": r.id,
    "Customer": r.customer,
    "Currency": r.currency.toUpperCase(),
    "Gross Amount (cents)": String(r.amount_paid),
    "Credit Notes": r.credit_note_ids.join(", ") || "-",
    "Net Amount (cents)": String(r.net_invoice_amount),
    "Tax (cents)": String(r.tax),
    "Status": r.status,
    "Date": r.created,
  }));
  return formatCSV(headers, csvRows);
}

function buildCreditNoteSection(creditNotes: CreditNoteRecord[], maxResults: number): string {
  if (creditNotes.length === 0) return "No credit notes.";
  const shown = creditNotes.slice(0, maxResults);
  const headers = ["Credit Note ID", "Invoice ID", "Currency", "Amount (cents)", "Reason", "Date"];
  const csvRows: Record<string, string>[] = shown.map(cn => ({
    "Credit Note ID": cn.id,
    "Invoice ID": cn.invoice,
    "Currency": cn.currency.toUpperCase(),
    "Amount (cents)": String(cn.amount),
    "Reason": cn.reason ?? "-",
    "Date": new Date(cn.created * 1000).toISOString().split("T")[0] ?? "",
  }));
  return formatCSV(headers, csvRows);
}

function buildTaxBreakdownSection(rows: TaxBreakdownRow[], maxResults: number): string {
  const shown = rows.slice(0, maxResults);
  const headers = ["Tax Rate ID", "Display Name", "Rate %", "Tax Type", "Invoice Count", "Taxable Amount (cents)", "Tax Collected (cents)"];
  const csvRows: Record<string, string>[] = shown.map(r => ({
    "Tax Rate ID": r.tax_rate_id,
    "Display Name": r.tax_rate_display_name ?? "-",
    "Rate %": r.tax_rate_percentage !== null ? String(r.tax_rate_percentage) : "-",
    "Tax Type": r.tax_type ?? "-",
    "Invoice Count": String(r.invoice_count),
    "Taxable Amount (cents)": String(r.total_taxable_amount),
    "Tax Collected (cents)": String(r.total_tax_collected),
  }));
  return formatCSV(headers, csvRows);
}

function buildTaxSettingsSection(taxSettings: TaxSettings): string {
  return [
    `Status: ${taxSettings.status}`,
    `Tax Behavior: ${taxSettings.defaults?.tax_behavior ?? "-"}`,
    `Tax Code: ${taxSettings.defaults?.tax_code ?? "-"}`,
    `Head Office Country: ${taxSettings.head_office?.address?.country ?? "-"}`,
    `Head Office State: ${taxSettings.head_office?.address?.state ?? "-"}`,
  ].join("\n");
}

function buildOutputContent(
  params: PeriodRevenueExportParams,
  invoices: InvoiceRecord[],
  creditNotes: CreditNoteRecord[],
  revenueAggregates: RevenueAggregate[],
  sortedLedger: LedgerRow[],
  taxBreakdownByRate: TaxBreakdownRow[],
  taxSettings: TaxSettings | null,
  maxResults: number,
): string {
  const s = new Date(params.period_start * 1000).toISOString().split("T")[0];
  const e = new Date(params.period_end * 1000).toISOString().split("T")[0];
  const netDisplay = revenueAggregates.map(a => `${a.net_revenue} ${a.currency.toUpperCase()}`).join(", ") || "0";
  const safeMode = sanitizeForOutput(params.mode);
  const ctx = `Period: ${s} to ${e} | Mode: ${safeMode} | ${invoices.length} invoices, ${creditNotes.length} credit notes | Net Revenue: ${netDisplay}`;
  const parts: string[] = [
    ctx,
    "\n## Period Revenue Summary",
    buildSummarySection(revenueAggregates),
    "\n## Invoice Ledger",
    buildInvoiceLedgerSection(sortedLedger, maxResults),
    "\n## Credit Note Register",
    buildCreditNoteSection(creditNotes, maxResults),
  ];
  if (params.mode === "tax_audit") {
    parts.push(
      "\n## Tax Rate Breakdown",
      taxBreakdownByRate.length > 0
        ? buildTaxBreakdownSection(taxBreakdownByRate, maxResults)
        : "No tax rate data available.",
      "\n## Tax Account Settings",
      taxSettings ? buildTaxSettingsSection(taxSettings) : "Tax account settings unavailable.",
    );
  }
  return parts.join("\n");
}

function buildHints(
  params: PeriodRevenueExportParams,
  invoices: InvoiceRecord[],
  creditNoteCount: number,
  revenueAggregates: RevenueAggregate[],
  taxBreakdownByRate: TaxBreakdownRow[],
  invoicesHasMore: boolean,
  degraded: string[],
  creditNotesHasMore?: boolean,
): string[] {
  const hints: string[] = [
    "All monetary amounts are in the smallest currency unit (e.g., cents for USD). Divide by 100 to convert to decimal values.",
    "Invoice status values: draft (not finalized), open (outstanding), paid (collected), void (cancelled), uncollectible (bad debt written off).",
    "Credit notes reduce the gross billed amount. Net revenue = sum(invoice.amount_paid) - sum(credit_note.amount) for the period.",
    "The created timestamp on credit notes reflects credit note issuance date, which may differ from the referenced invoice date for late-issued credits.",
    "Stripe has no native joined CreditNote+Invoice aggregate endpoint. This tool performs the join client-side on credit_note.invoice = invoice.id.",
  ];
  if (creditNoteCount === 0) {
    hints.push("No credit notes found for this period — net revenue equals gross billed amount.");
  }
  if (revenueAggregates.length > 1) {
    hints.push("Multiple currencies detected in this period. Net revenue is computed per currency separately — cross-currency aggregation requires exchange rate conversion not performed by this tool.");
  }
  if (params.mode === "tax_audit" && taxBreakdownByRate.length === 0) {
    hints.push("No tax rates found on invoices for this period. Verify Stripe Tax is enabled and configured for the account, or that invoices have default_tax_rates populated.");
  }
  const openCount = invoices.filter(i => i.status === "open").length;
  if (openCount > 0) {
    hints.push(`${openCount} open (unpaid) invoices included in results. These represent outstanding AR not yet collected revenue.`);
  }
  if (invoicesHasMore) {
    const lastId = invoices[invoices.length - 1]?.id ?? "";
    hints.push(`Invoice list was truncated at limit=${params.limit ?? 100}. Use starting_after=${lastId} to retrieve additional pages. Net revenue totals are incomplete.`);
  }
  if (params.starting_after || params.ending_before) {
    hints.push(
      "Credit-note pagination is not supported on continuation pages: credit notes are always fetched from the beginning of the period window regardless of the invoice cursor. " +
      "If credit note coverage is incomplete, refine the date range (period_start/period_end) so all credit notes fit within the limit (default 100).",
    );
  }
  if (creditNotesHasMore) {
    hints.push(`Credit note list was truncated at limit=${params.limit ?? 100}. Some credit notes may be missing from the net revenue join. Narrow the date range so all credit notes fit within one page.`);
  }
  if (degraded.length > 0) {
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable`);
  }
  return hints;
}

// ─── Handler ─────────────────────────────────────────────────────

export const periodRevenueExportHandler = async (rawParams: Record<string, unknown>, ctx: ToolContext<StripeClient>): Promise<ToolResult> => {
  const p = rawParams as Record<string, unknown>;
  validateRequiredString(p, "mode");
  const modeRaw = String(p["mode"]);
  if (!VALID_MODES.includes(modeRaw as any)) {
    throw validationError("mode", `must be one of: ${VALID_MODES.join(", ")}`);
  }
  const params = rawParams as unknown as PeriodRevenueExportParams;

  const [r1, r2] = await Promise.allSettled([
    fetchInvoices(ctx, params),
    fetchCreditNotes(ctx, params),
  ]);

  if (r1.status !== "fulfilled") throw r1.reason as Error;
  const invoiceResp = r1.value;
  if (!invoiceResp?.data) {
    throw noDataError("Invoice", "period revenue export — Stripe returned no data array");
  }
  const invoices = invoiceResp.data;
  const invoicesHasMore = invoiceResp.has_more;

  const degraded: string[] = [];
  const creditNotesResp = r2.status === "fulfilled" ? r2.value : null;
  const creditNotes = creditNotesResp?.data ?? [];
  const creditNotesHasMore = creditNotesResp?.has_more ?? false;
  if (r2.status === "rejected") degraded.push("CreditNote");

  if (invoices.length === 0) {
    const s = new Date(params.period_start * 1000).toISOString().split("T")[0];
    const e = new Date(params.period_end * 1000).toISOString().split("T")[0];
    return {
      content: `No Invoice data found for the period ${s} to ${e}.`,
      hints: ["All monetary amounts are in the smallest currency unit (e.g., cents for USD). Divide by 100 to convert to decimal values."],
      pagination: undefined,
    };
  }

  let taxSettings: TaxSettings | null = null;
  let taxRate: TaxRateDetail | null = null;
  if (params.mode === "tax_audit") {
    const td = await fetchTaxData(ctx, invoices);
    taxSettings = td.taxSettings;
    taxRate = td.taxRate;
    degraded.push(...td.degraded);
  }

  const invoicesWithCredits = joinCreditNotes(invoices, creditNotes);
  const revenueAggregates = computeRevenueAggregates(invoicesWithCredits);
  const sortedLedger = sortInvoiceLedger(invoicesWithCredits);

  let taxBreakdownByRate: TaxBreakdownRow[] = [];
  if (params.mode === "tax_audit") {
    const taxEnriched = enrichWithTax(invoicesWithCredits, taxSettings, taxRate);
    taxBreakdownByRate = groupByTaxRate(taxEnriched);
  }

  const budget = getTokenBudget("detailed", ctx.env);
  const maxResults = getMaxResults("detailed");
  const content = buildOutputContent(
    params, invoices, creditNotes, revenueAggregates,
    sortedLedger, taxBreakdownByRate, taxSettings, maxResults,
  );
  const { content: trimmed, pagination } = enforceTokenBudget(
    content, budget, invoices.length, Math.min(invoices.length, maxResults), 0,
  );

  // Emit nextCursor (Stripe ID of last invoice) when more pages exist
  const lastInvoiceId = invoices[invoices.length - 1]?.id ?? "";
  const finalPagination = invoicesHasMore
    ? { ...pagination, hasMore: true, nextCursor: lastInvoiceId }
    : pagination;

  const hints = buildHints(
    params, invoices, creditNotes.length, revenueAggregates,
    taxBreakdownByRate, invoicesHasMore, degraded, creditNotesHasMore,
  );

  return { content: trimmed, hints, pagination: finalPagination };
};

void PeriodRevenueExportInput;
