import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { StripeClient } from "../../adapter/client.js";
import { QuarterlyTaxReconciliationInput } from "./schema.js";
import type {
  QuarterlyTaxReconciliationParams,
  TaxRegistration,
  TaxRate,
  Invoice,
  Customer,
  ExchangeRateResponse,
  InvoiceTaxLine,
  EnrichedTaxLine,
  NormalizedTaxLine,
  JurisdictionSummary,
  MatchedEntry,
  NoInvoicesEntry,
  UnregisteredEntry,
  ReconciliationReport,
  CustomerTaxId,
  InvoiceCustomerTaxId,
} from "./types.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/stripe-output.js";
import { noDataError, validateRequiredString, isFeatureNotActivatedError, featureNotActivatedResult } from "../../adapter/stripe-errors.js";

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchTaxRegistrations(ctx: ToolContext<StripeClient>): Promise<TaxRegistration[]> {
  const resp = await ctx.provider.get<{ data: TaxRegistration[]; has_more: boolean }>(
    "/v1/tax/registrations",
    { status: "active", limit: "100" },
  );
  return resp.data ?? [];
}

async function fetchTaxRates(ctx: ToolContext<StripeClient>): Promise<TaxRate[]> {
  const resp = await ctx.provider.get<{ data: TaxRate[]; has_more: boolean }>(
    "/v1/tax_rates",
    { active: "true", limit: "100" },
  );
  return resp.data ?? [];
}

async function fetchInvoices(
  ctx: ToolContext<StripeClient>,
  params: QuarterlyTaxReconciliationParams,
): Promise<Invoice[]> {
  const queryParams: Record<string, string> = {
    "created[gte]": String(params.period_start),
    "created[lte]": String(params.period_end),
    status: params.invoice_status ?? "paid",
    limit: String(params.limit ?? 100),
  };
  const resp = await ctx.provider.get<{ data: Invoice[]; has_more: boolean }>(
    "/v1/invoices",
    queryParams,
  );
  return resp.data ?? [];
}

async function fetchCustomers(ctx: ToolContext<StripeClient>): Promise<Customer[]> {
  const resp = await ctx.provider.get<{ data: Customer[]; has_more: boolean }>(
    "/v1/customers",
    { limit: "100", "expand[]": "tax_ids" },
  );
  return resp.data ?? [];
}

async function fetchExchangeRates(
  ctx: ToolContext<StripeClient>,
  params: QuarterlyTaxReconciliationParams,
): Promise<ExchangeRateResponse> {
  return ctx.provider.get<ExchangeRateResponse>(
    `/v1/exchange_rates/${params.reporting_currency}`,
    {},
  );
}

// ─── Transform helpers ───────────────────────────────────────────

function filterActiveRegistrations(
  registrations: TaxRegistration[],
  params: QuarterlyTaxReconciliationParams,
): TaxRegistration[] {
  return registrations.filter((reg) => {
    if (reg.status !== "active") return false;
    if (reg.active_from > params.period_end) return false;
    if (reg.expires_at !== null && reg.expires_at < params.period_start) return false;
    if (params.jurisdiction && reg.country.toUpperCase() !== params.jurisdiction.toUpperCase()) {
      return false;
    }
    return true;
  });
}

function extractInvoiceTaxLines(invoices: Invoice[]): InvoiceTaxLine[] {
  const lines: InvoiceTaxLine[] = [];
  for (const invoice of invoices) {
    const taxAmounts = invoice.total_tax_amounts;
    if (taxAmounts && taxAmounts.length > 0) {
      for (const taxEntry of taxAmounts) {
        lines.push({
          invoice_id: invoice.id,
          customer_id: invoice.customer,
          currency: invoice.currency,
          tax_amount_cents: taxEntry.amount,
          tax_rate_id: taxEntry.tax_rate,
          inclusive: taxEntry.inclusive,
          invoice_created: invoice.created,
          invoice_customer_tax_ids: invoice.customer_tax_ids ?? [],
        });
      }
    } else if (invoice.tax > 0) {
      lines.push({
        invoice_id: invoice.id,
        customer_id: invoice.customer,
        currency: invoice.currency,
        tax_amount_cents: invoice.tax,
        tax_rate_id: null,
        inclusive: false,
        invoice_created: invoice.created,
        invoice_customer_tax_ids: invoice.customer_tax_ids ?? [],
      });
    }
  }
  return lines;
}

function derivePrimaryVatId(
  customerVatIds: CustomerTaxId[],
  invoiceTaxIds: InvoiceCustomerTaxId[],
): string | null {
  const fromCustomer = customerVatIds.find((id) => id.type.toLowerCase().includes("vat"));
  if (fromCustomer) return fromCustomer.value;
  const fromInvoice = invoiceTaxIds.find((id) => id.type.toLowerCase().includes("vat"));
  return fromInvoice?.value ?? null;
}

function enrichTaxLines(
  taxLines: InvoiceTaxLine[],
  taxRates: TaxRate[],
  customers: Customer[],
): EnrichedTaxLine[] {
  const taxRateMap = new Map<string, TaxRate>();
  for (const rate of taxRates) taxRateMap.set(rate.id, rate);

  const customerMap = new Map<string, Customer>();
  for (const customer of customers) customerMap.set(customer.id, customer);

  return taxLines.map((line) => {
    const taxRate = line.tax_rate_id ? taxRateMap.get(line.tax_rate_id) : undefined;
    const customer = customerMap.get(line.customer_id);
    const customerVatIds = customer?.tax_ids?.data ?? [];
    const primaryVatId = derivePrimaryVatId(customerVatIds, line.invoice_customer_tax_ids);
    const taxRateCountry = taxRate?.country ?? null;
    const customerAddressCountry = customer?.address?.country ?? null;
    return {
      ...line,
      tax_rate_country: taxRateCountry,
      tax_rate_percentage: taxRate?.percentage ?? null,
      tax_rate_display_name: taxRate?.display_name ?? null,
      customer_email: customer?.email ?? null,
      customer_name: customer?.name ?? null,
      customer_address_country: customerAddressCountry,
      customer_vat_ids: customerVatIds,
      primary_vat_id: primaryVatId,
      jurisdiction_country: taxRateCountry ?? customerAddressCountry ?? "UNKNOWN",
    };
  });
}

function normalizeTaxLines(
  enrichedLines: EnrichedTaxLine[],
  exchangeRates: ExchangeRateResponse | null,
  reportingCurrency: string,
): NormalizedTaxLine[] {
  return enrichedLines.map((line) => {
    let taxAmountReportingCents: number | null;
    let currencyConversionUnavailable: boolean;

    if (line.currency === reportingCurrency) {
      taxAmountReportingCents = line.tax_amount_cents;
      currencyConversionUnavailable = false;
    } else {
      const rate = exchangeRates?.rates[line.currency];
      if (rate !== undefined && rate > 0) {
        taxAmountReportingCents = Math.round(line.tax_amount_cents / rate);
        currencyConversionUnavailable = false;
      } else {
        taxAmountReportingCents = null;
        currencyConversionUnavailable = true;
      }
    }

    return {
      ...line,
      tax_amount_decimal: line.tax_amount_cents / 100,
      tax_amount_reporting_cents: taxAmountReportingCents,
      tax_amount_reporting_decimal:
        taxAmountReportingCents !== null ? taxAmountReportingCents / 100 : null,
      currency_conversion_unavailable: currencyConversionUnavailable,
    };
  });
}

function buildJurisdictionSummaries(
  groupMap: Map<string, {
    lines: NormalizedTaxLine[];
    invoiceIds: Set<string>;
    customerIds: Set<string>;
    vatIds: Set<string>;
    localByCurrency: Map<string, number>;
  }>,
): JurisdictionSummary[] {
  const result: JurisdictionSummary[] = [];
  for (const [country, group] of groupMap.entries()) {
    const convertible = group.lines.filter((l) => !l.currency_conversion_unavailable);
    const totalReporting = convertible.length > 0
      ? convertible.reduce((sum, l) => sum + (l.tax_amount_reporting_cents ?? 0), 0)
      : null;
    const localByCurrency: Record<string, number> = {};
    for (const [cur, amt] of group.localByCurrency.entries()) localByCurrency[cur] = amt;
    result.push({
      jurisdiction_country: country,
      total_tax_local_by_currency: localByCurrency,
      total_tax_reporting_cents: totalReporting,
      invoice_count: group.invoiceIds.size,
      customer_count: group.customerIds.size,
      vat_id_list: Array.from(group.vatIds),
      has_conversion_gap: group.lines.some((l) => l.currency_conversion_unavailable),
      customers_missing_vat_id_count: group.lines.filter((l) => l.primary_vat_id === null).length,
    });
  }
  result.sort((a, b) => (b.total_tax_reporting_cents ?? -1) - (a.total_tax_reporting_cents ?? -1));
  return result;
}

function aggregateJurisdictions(normalizedLines: NormalizedTaxLine[]): JurisdictionSummary[] {
  const groupMap = new Map<string, {
    lines: NormalizedTaxLine[];
    invoiceIds: Set<string>;
    customerIds: Set<string>;
    vatIds: Set<string>;
    localByCurrency: Map<string, number>;
  }>();

  for (const line of normalizedLines) {
    const key = line.jurisdiction_country;
    if (!groupMap.has(key)) {
      groupMap.set(key, {
        lines: [],
        invoiceIds: new Set(),
        customerIds: new Set(),
        vatIds: new Set(),
        localByCurrency: new Map(),
      });
    }
    const group = groupMap.get(key)!;
    group.lines.push(line);
    group.invoiceIds.add(line.invoice_id);
    group.customerIds.add(line.customer_id);
    if (line.primary_vat_id !== null) group.vatIds.add(line.primary_vat_id);
    group.localByCurrency.set(
      line.currency,
      (group.localByCurrency.get(line.currency) ?? 0) + line.tax_amount_cents,
    );
  }

  return buildJurisdictionSummaries(groupMap);
}

function computeReconciliationReport(
  activeRegistrations: TaxRegistration[],
  jurisdictionSummary: JurisdictionSummary[],
  normalizedLines: NormalizedTaxLine[],
  exchangeRates: ExchangeRateResponse | null,
): ReconciliationReport {
  const summaryByCountry = new Map<string, JurisdictionSummary>();
  for (const s of jurisdictionSummary) summaryByCountry.set(s.jurisdiction_country.toUpperCase(), s);

  const registeredCountries = new Set(activeRegistrations.map((r) => r.country.toUpperCase()));
  const matched: MatchedEntry[] = [];
  const noInvoicesFound: NoInvoicesEntry[] = [];

  for (const reg of activeRegistrations) {
    const key = reg.country.toUpperCase();
    const summary = summaryByCountry.get(key);
    if (summary) {
      matched.push({ registration_id: reg.id, country: reg.country, registration_status: "MATCHED", summary });
    } else {
      noInvoicesFound.push({
        registration_id: reg.id, country: reg.country,
        registration_status: "NO_INVOICES_FOUND", total_tax_reporting_cents: 0, invoice_count: 0,
      });
    }
  }

  const unregistered: UnregisteredEntry[] = [];
  for (const summary of jurisdictionSummary) {
    if (!registeredCountries.has(summary.jurisdiction_country.toUpperCase())) {
      unregistered.push({
        country: summary.jurisdiction_country,
        registration_status: "UNREGISTERED",
        summary,
        action_required: "Review registration obligation for this jurisdiction",
      });
    }
  }

  const totalTax = matched.reduce((sum, m) => sum + (m.summary.total_tax_reporting_cents ?? 0), 0);
  const invoiceCountTotal = matched.reduce((sum, m) => sum + m.summary.invoice_count, 0);
  const vatIdsMissing = jurisdictionSummary.reduce((sum, s) => sum + s.customers_missing_vat_id_count, 0);
  return {
    matched, no_invoices: noInvoicesFound, unregistered,
    total_tax_all_jurisdictions_reporting_cents: totalTax,
    invoice_count_total: invoiceCountTotal,
    customer_count_total: new Set(normalizedLines.map((l) => l.customer_id)).size,
    jurisdiction_count: activeRegistrations.length,
    vat_ids_missing_count: vatIdsMissing,
    exchange_rate_snapshot: exchangeRates?.rates ?? {},
  };
}

// ─── Format helpers ──────────────────────────────────────────────

function formatLocalAmounts(localByCurrency: Record<string, number>): string {
  return Object.entries(localByCurrency)
    .map(([cur, amt]) => `${(amt / 100).toFixed(2)} ${cur.toUpperCase()}`)
    .join(", ") || "—";
}

function buildOutputContent(
  report: ReconciliationReport,
  currency: string,
  maxResults: number,
  contextLine: string,
): string {
  const cur = currency.toUpperCase();

  const summarySection = [
    "## Reconciliation Summary",
    `Total Tax (${cur}): ${(report.total_tax_all_jurisdictions_reporting_cents / 100).toFixed(2)} ${cur}`,
    `Total Invoices: ${report.invoice_count_total}`,
    `Total Customers: ${report.customer_count_total}`,
    `Active Registrations: ${report.jurisdiction_count}`,
    `Matched Jurisdictions: ${report.matched.length}`,
    `Zero-Activity Registrations: ${report.no_invoices.length}`,
    `Unregistered Jurisdictions: ${report.unregistered.length}`,
    `VAT IDs Missing: ${report.vat_ids_missing_count}`,
  ].join("\n");

  const matchedHeaders = ["Country", "Total Tax (Reporting Currency)", "Total Tax (Local)", "Invoice Count", "Customer Count", "VAT IDs on Record", "Currencies"];
  const matchedRows: Record<string, string>[] = report.matched.slice(0, maxResults).map((m) => ({
    "Country": m.country,
    "Total Tax (Reporting Currency)": m.summary.total_tax_reporting_cents !== null
      ? `${(m.summary.total_tax_reporting_cents / 100).toFixed(2)} ${cur}`
      : "N/A (conversion unavailable)",
    "Total Tax (Local)": formatLocalAmounts(m.summary.total_tax_local_by_currency),
    "Invoice Count": String(m.summary.invoice_count),
    "Customer Count": String(m.summary.customer_count),
    "VAT IDs on Record": m.summary.vat_id_list.length > 0 ? m.summary.vat_id_list.join(", ") : "None",
    "Currencies": Object.keys(m.summary.total_tax_local_by_currency).join(", "),
  }));

  const noInvoiceSection = report.no_invoices.length > 0
    ? `## Registrations with No Invoice Activity\n${report.no_invoices.map((n) => `- ${n.country}`).join("\n")}`
    : "## Registrations with No Invoice Activity\n(none)";

  const unregHeaders = ["Country", "Total Tax (Reporting Currency)", "Invoice Count", "Action Required"];
  const unregRows: Record<string, string>[] = report.unregistered.slice(0, maxResults).map((u) => ({
    "Country": u.country,
    "Total Tax (Reporting Currency)": u.summary.total_tax_reporting_cents !== null
      ? `${(u.summary.total_tax_reporting_cents / 100).toFixed(2)} ${cur}`
      : "N/A",
    "Invoice Count": String(u.summary.invoice_count),
    "Action Required": u.action_required,
  }));

  const rateLines = Object.entries(report.exchange_rate_snapshot)
    .map(([k, v]) => `${k}: ${v}`)
    .join("\n");

  return [
    contextLine, "",
    summarySection, "",
    "## Matched Jurisdictions",
    matchedRows.length > 0 ? formatCSV(matchedHeaders, matchedRows) : "(none)", "",
    noInvoiceSection, "",
    "## Unregistered Jurisdictions with Tax Activity",
    unregRows.length > 0 ? formatCSV(unregHeaders, unregRows) : "(none)", "",
    `## Exchange Rate Snapshot (base: ${cur})`,
    rateLines || "(not available)",
  ].join("\n");
}

// ─── Handler ─────────────────────────────────────────────────────

export const quarterlyTaxReconciliationHandler = async (rawParams: Record<string, unknown>, ctx: ToolContext<StripeClient>): Promise<ToolResult> => {
  const p = rawParams as Record<string, unknown>;
  validateRequiredString(p, "reporting_currency");
  const params = rawParams as unknown as QuarterlyTaxReconciliationParams;

  // Step 1: Fetch all data in parallel
  const [r1, r2, r3, r4, r5] = await Promise.allSettled([
    fetchTaxRegistrations(ctx),
    fetchTaxRates(ctx),
    fetchInvoices(ctx, params),
    fetchCustomers(ctx),
    fetchExchangeRates(ctx, params),
  ]);

  // Critical calls: raise immediately on failure
  if (r1.status === "rejected") {
    const activationMsg = isFeatureNotActivatedError(r1.reason);
    if (activationMsg) return featureNotActivatedResult("Quarterly Tax Reconciliation", activationMsg);
    throw r1.reason;
  }
  if (r3.status === "rejected") throw r3.reason;

  const registrations = r1.value;
  const taxRates = r2.status === "fulfilled" ? r2.value : [];
  const invoices = r3.value;
  const customers = r4.status === "fulfilled" ? r4.value : [];
  const exchangeRates = r5.status === "fulfilled" ? r5.value : null;

  const degraded: string[] = [];
  if (r2.status === "rejected") degraded.push("TaxRates");
  if (r4.status === "rejected") degraded.push("Customers");
  if (r5.status === "rejected") degraded.push("ExchangeRates");

  // Step 2: Transform
  const activeRegistrations = filterActiveRegistrations(registrations, params);
  if (activeRegistrations.length === 0 && invoices.length === 0) {
    throw noDataError("Invoice", "quarterly reconciliation period");
  }

  const invoiceTaxLines = extractInvoiceTaxLines(invoices);
  const enrichedLines = enrichTaxLines(invoiceTaxLines, taxRates, customers);
  const normalizedLines = normalizeTaxLines(enrichedLines, exchangeRates, params.reporting_currency);
  const jurisdictionSummary = aggregateJurisdictions(normalizedLines);
  const report = computeReconciliationReport(activeRegistrations, jurisdictionSummary, normalizedLines, exchangeRates);

  // Step 3: Format output
  const budget = getTokenBudget("detailed", ctx.env);
  const maxResults = getMaxResults("detailed");
  const periodStart = new Date(params.period_start * 1000).toISOString().split("T")[0];
  const periodEnd = new Date(params.period_end * 1000).toISOString().split("T")[0];
  const contextLine = `Reconciling ${report.invoice_count_total} invoices across ${report.jurisdiction_count} active registrations for period ${periodStart}–${periodEnd} in ${params.reporting_currency}`;
  const content = buildOutputContent(report, params.reporting_currency, maxResults, contextLine);
  const total = report.matched.length + report.no_invoices.length + report.unregistered.length;
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, total, total, 0);

  // Step 4: Hints
  const hints: string[] = [
    "Tax amounts in the Stripe API are in smallest currency unit (cents for USD, pence for GBP); all displayed values are divided by 100.",
    "Exchange rates from GET /v1/exchange_rates/{rate_id} are Stripe's internal snapshot rates — for regulatory filings, verify against ECB (EU), HMRC (UK), or IRS (US) official period-end rates.",
    "VAT IDs stored on customer records are NOT validated against VIES or equivalent authority by this tool — external validation is required for B2B reverse-charge compliance.",
    "Tax transaction ledger cannot be listed directly from the Stripe API (MISSING_OPERATION: no /v1/tax/transactions list endpoint). This tool reconstructs tax amounts from Invoice.total_tax_amounts[] fields as the authoritative proxy.",
    "Cursor-based pagination is applied automatically when has_more is true on any list call.",
  ];
  if (report.no_invoices.length > 0) {
    hints.push(`${report.no_invoices.length} registered jurisdiction(s) have no invoice tax activity this period — verify filing obligations even for zero-revenue periods.`);
  }
  if (report.unregistered.length > 0) {
    hints.push(`${report.unregistered.length} jurisdiction(s) with tax activity detected but no active registration found — review registration compliance immediately.`);
  }
  if (report.vat_ids_missing_count > 0) {
    hints.push(`${report.vat_ids_missing_count} invoice line(s) have no VAT ID on record — may indicate B2C transactions or missing B2B onboarding data.`);
  }
  if (normalizedLines.some((l) => l.currency_conversion_unavailable)) {
    hints.push(`Some invoice currencies could not be converted to ${params.reporting_currency} — those amounts are excluded from reporting-currency totals. Inspect 'Total Tax (Local)' column for local currency amounts.`);
  }
  if (degraded.length > 0) {
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable`);
  }

  return { content: trimmed, hints, pagination };
};

void QuarterlyTaxReconciliationInput;
