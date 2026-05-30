import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { StripeClient } from "../../adapter/client.js";
import { TaxDisputeAuditInput } from "./schema.js";
import type {
  TaxDisputeAuditParams,
  InvoiceResponse,
  TaxTransactionResponse,
  TaxLineItem,
  CustomerResponse,
  TaxId,
  ReverseChargeAssessment,
} from "./types.js";
import { formatCSV } from "../../adapter/stripe-output.js";
import { enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/stripe-output.js";
import { noDataError, validateRequiredString, isFeatureNotActivatedError, featureNotActivatedResult } from "../../adapter/stripe-errors.js";

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchInvoice(ctx: ToolContext<StripeClient>, invoiceId: string): Promise<InvoiceResponse> {
  return ctx.provider.get<InvoiceResponse>(`/v1/invoices/${invoiceId}`);
}

async function fetchTaxTransaction(
  ctx: ToolContext<StripeClient>,
  transactionId: string,
): Promise<TaxTransactionResponse> {
  return ctx.provider.get<TaxTransactionResponse>(`/v1/tax/transactions/${transactionId}`);
}

async function fetchTaxLineItems(
  ctx: ToolContext<StripeClient>,
  transactionId: string,
): Promise<{ data: TaxLineItem[]; has_more: boolean }> {
  return ctx.provider.get<{ data: TaxLineItem[]; has_more: boolean }>(
    `/v1/tax/transactions/${transactionId}/line_items`,
    { limit: "50" },
  );
}

async function fetchCustomer(ctx: ToolContext<StripeClient>, customerId: string): Promise<CustomerResponse> {
  return ctx.provider.get<CustomerResponse>(`/v1/customers/${customerId}`);
}

async function fetchCustomerTaxIds(
  ctx: ToolContext<StripeClient>,
  customerId: string,
): Promise<{ data: TaxId[]; has_more: boolean }> {
  return ctx.provider.get<{ data: TaxId[]; has_more: boolean }>(
    `/v1/customers/${customerId}/tax_ids`,
    { limit: "50" },
  );
}

// ─── Derive / Compute helpers ────────────────────────────────────

function deriveTaxExemptLabel(taxExempt: string): string {
  const labels: Record<string, string> = {
    none: "Taxable",
    exempt: "Tax Exempt",
    reverse_charge: "Reverse Charge",
  };
  return labels[taxExempt] ?? taxExempt;
}

function computeReverseChargeAssessment(
  taxIdsData: TaxId[],
  invoiceCreated: number,
  taxExempt: string,
): ReverseChargeAssessment {
  const vat_ids_at_invoice_time = taxIdsData.filter((item) => item.created <= invoiceCreated);
  const vat_ids_registered_after = taxIdsData.filter((item) => item.created > invoiceCreated);
  const active_vat_id =
    vat_ids_at_invoice_time.find((item) => item.verification.status === "verified") ?? null;
  const eligible = taxExempt === "reverse_charge" && vat_ids_at_invoice_time.length > 0;
  return {
    eligible,
    vat_ids_at_invoice_time,
    vat_ids_registered_after,
    active_vat_id,
    customer_tax_exempt_status: taxExempt,
  };
}

// ─── Format helpers ──────────────────────────────────────────────

function formatUnixDate(ts: number | null | undefined): string {
  if (!ts) return "N/A";
  return new Date(ts * 1000).toISOString().split("T")[0] ?? "N/A";
}

function formatAmount(cents: number, currency: string): string {
  return `${currency.toUpperCase()} ${(cents / 100).toFixed(2)}`;
}

function buildInvoiceSummaryKV(invoice: InvoiceResponse, taxPct: string): string {
  return [
    `Invoice ID: ${invoice.id}`,
    `Status: ${invoice.status}`,
    `Currency: ${invoice.currency.toUpperCase()}`,
    `Total: ${formatAmount(invoice.total, invoice.currency)}`,
    `Tax Amount: ${formatAmount(invoice.tax, invoice.currency)} (${taxPct}%)`,
    `Amount Due: ${formatAmount(invoice.amount_due, invoice.currency)}`,
    `Amount Paid: ${formatAmount(invoice.amount_paid, invoice.currency)}`,
    `Automatic Tax Enabled: ${invoice.automatic_tax.enabled ? "Yes" : "No"}`,
    `Automatic Tax Status: ${invoice.automatic_tax.status}`,
    `Created: ${formatUnixDate(invoice.created)}`,
    `Due Date: ${formatUnixDate(invoice.due_date ?? undefined)}`,
    `Subscription: ${invoice.subscription ?? "N/A"}`,
  ].join("\n");
}

function buildTaxTransactionKV(tx: TaxTransactionResponse, isReversed: boolean): string {
  return [
    `Transaction ID: ${tx.id}`,
    `Type: ${tx.type}`,
    `Reference: ${tx.reference}`,
    `Tax Date: ${formatUnixDate(tx.tax_date)}`,
    `Amount Total: ${formatAmount(tx.amount_total, tx.currency)}`,
    `Currency: ${tx.currency.toUpperCase()}`,
    `Is Reversed: ${isReversed ? "Yes" : "No"}`,
    `Reversal Of: ${tx.reversal?.original_transaction ?? "N/A"}`,
  ].join("\n");
}

function buildTaxLineItemsTable(items: TaxLineItem[], maxResults: number): string {
  if (items.length === 0) return "No tax line items available.";
  const headers = ["Description", "Amount", "Tax Amount", "Tax Code", "Tax Behavior", "Reference"];
  const shown = items.slice(0, maxResults);
  const rows: Record<string, string>[] = shown.map((item) => ({
    "Description": item.description,
    "Amount": (item.amount / 100).toFixed(2),
    "Tax Amount": (item.amount_tax / 100).toFixed(2),
    "Tax Code": item.tax_code,
    "Tax Behavior": item.tax_behavior,
    "Reference": item.reference,
  }));
  return formatCSV(headers, rows);
}

function buildCustomerProfileKV(customer: CustomerResponse, taxExemptLabel: string): string {
  return [
    `Customer ID: ${customer.id}`,
    `Name: ${customer.name}`,
    `Email: ${customer.email}`,
    `Tax Status: ${taxExemptLabel}`,
    `Currency: ${customer.currency.toUpperCase()}`,
    `Created: ${formatUnixDate(customer.created)}`,
  ].join("\n");
}

function buildVatIdHistoryTable(vatIds: TaxId[], maxResults: number): string {
  if (vatIds.length === 0) return "No VAT IDs registered at invoice time.";
  const headers = ["Type", "Value", "Country", "Registered At", "Verification Status"];
  const shown = vatIds.slice(0, maxResults);
  const rows: Record<string, string>[] = shown.map((vat) => ({
    "Type": vat.type,
    "Value": vat.value,
    "Country": vat.country,
    "Registered At": formatUnixDate(vat.created),
    "Verification Status": vat.verification.status,
  }));
  return formatCSV(headers, rows);
}

function buildReverseChargeKV(assessment: ReverseChargeAssessment): string {
  const activeId = assessment.active_vat_id;
  return [
    `Eligible: ${assessment.eligible ? "Yes" : "No"}`,
    `Customer Tax Exempt Status: ${assessment.customer_tax_exempt_status}`,
    `VAT IDs at Invoice Time: ${assessment.vat_ids_at_invoice_time.length}`,
    `VAT IDs Registered After Invoice: ${assessment.vat_ids_registered_after.length}`,
    `Active Verified VAT ID: ${activeId ? `${activeId.type} ${activeId.value} (${activeId.country})` : "None"}`,
  ].join("\n");
}

function buildHints(
  invoice: InvoiceResponse,
  taxLineItems: TaxLineItem[],
  assessment: ReverseChargeAssessment,
  auditWarnings: string[],
  isReversed: boolean,
  degraded: string[],
): string[] {
  const hints: string[] = [
    "Invoice status values: draft=unpaid draft, open=awaiting payment, paid=settled, uncollectible=written off, void=cancelled",
    "Tax transaction type values: transaction=original charge event, reversal=corrective credit event",
    "Customer tax_exempt values: none=standard taxable, exempt=fully exempt, reverse_charge=B2B reverse-charge applies",
    "VAT ID verification.status values: pending=not yet checked, unavailable=verification not possible for this ID type, unverified=check failed, verified=confirmed valid",
  ];
  if (!invoice.automatic_tax.enabled) {
    hints.push(
      "Automatic Stripe Tax was NOT enabled on this invoice — tax was applied via manual tax_rates, not a Stripe Tax transaction. Verify that the provided tax_transaction_id corresponds to the manual rate applied on this invoice.",
    );
  }
  if (assessment.eligible) {
    hints.push(
      "Customer qualifies for reverse-charge: a verified VAT ID was registered before the invoice date and tax_exempt status is 'reverse_charge'. The dispute may be valid if reverse-charge was not applied at billing time.",
    );
  }
  if (!assessment.eligible && assessment.vat_ids_at_invoice_time.length === 0) {
    hints.push(
      "No VAT ID was registered for this customer at the time of invoice creation — reverse-charge applicability cannot be established from VAT ID history alone.",
    );
  }
  if (isReversed) {
    hints.push(
      "This tax transaction has already been reversed. Verify whether a corrective invoice or credit note was issued before issuing a dispute determination.",
    );
  }
  if (auditWarnings.length > 0) {
    hints.push(
      "Audit warnings detected. Review cross-entity consistency before issuing a determination.",
    );
  }
  if (taxLineItems.length === 0) {
    hints.push(
      "Tax transaction line items could not be retrieved. Manual inspection in the Stripe Tax dashboard is required to complete the per-line dispute breakdown.",
    );
  }
  if (degraded.length > 0) {
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable`);
  }
  return hints;
}

// ─── Handler ─────────────────────────────────────────────────────

export const taxDisputeAuditHandler = async (rawParams: Record<string, unknown>, ctx: ToolContext<StripeClient>): Promise<ToolResult> => {
  const p = rawParams as Record<string, unknown>;
  validateRequiredString(p, "invoice_id");
  validateRequiredString(p, "tax_transaction_id");
  const params = rawParams as unknown as TaxDisputeAuditParams;

  // Step 1: Fetch c1 and c2 in parallel (both user-provided, no dependencies)
  const [r1, r2] = await Promise.allSettled([
    fetchInvoice(ctx, params.invoice_id),
    fetchTaxTransaction(ctx, params.tax_transaction_id),
  ]);
  if (r1.status === "rejected") throw noDataError("Invoice", params.invoice_id);
  if (r2.status === "rejected") {
    const activationMsg = isFeatureNotActivatedError(r2.reason);
    if (activationMsg) return featureNotActivatedResult("Tax Dispute Audit", activationMsg);
    // Tax transaction not found — return informational response
    const invoice = r1.status === "fulfilled" ? r1.value : null;
    const content = [
      `Tax dispute audit for invoice ${params.invoice_id} — tax transaction ${params.tax_transaction_id} not found`,
      "",
      "## Invoice Summary",
      invoice ? `Invoice ${invoice.id} — status: ${invoice.status}, amount: ${(invoice.amount_due / 100).toFixed(2)} ${invoice.currency}` : "Invoice data available.",
      "",
      "## Tax Transaction",
      `Tax transaction '${params.tax_transaction_id}' was not found. This may indicate:`,
      "- The tax transaction ID is incorrect",
      "- Stripe Tax is not activated for your account",
      "- The transaction was created in a different environment (live vs test)",
      "",
      "## Next Steps",
      "1. Verify the tax_transaction_id is correct (format: tax_xxx)",
      "2. If Stripe Tax is not activated, enable it at https://dashboard.stripe.com/tax",
    ].join("\n");
    const hints = [
      "Tax transaction IDs use the prefix 'tax_'. Verify the ID is correct.",
      "Stripe Tax must be activated before tax transactions are created.",
    ];
    return { content, hints };
  }
  const invoice = r1.value;
  const taxTransaction = r2.value;

  // Step 2: Fetch c3 (depends on c2) and c4 (depends on c1) in parallel
  const [r3, r4] = await Promise.allSettled([
    fetchTaxLineItems(ctx, taxTransaction.id),
    fetchCustomer(ctx, invoice.customer),
  ]);
  const degraded: string[] = [];
  const taxLineItemsData = r3.status === "fulfilled" ? r3.value.data : [];
  if (r3.status === "rejected") degraded.push("Tax Line Items");
  if (r4.status === "rejected") throw noDataError("Customer", invoice.customer);
  const customer = r4.value;

  // Step 3: Fetch c5 (depends on c4)
  const [r5] = await Promise.allSettled([fetchCustomerTaxIds(ctx, customer.id)]);
  const taxIdsData = r5.status === "fulfilled" ? r5.value.data : [];
  if (r5.status === "rejected") degraded.push("Customer Tax IDs");

  // Transform t1: invoice summary + audit warnings init
  const auditWarnings: string[] = [];
  const taxPct =
    invoice.total > 0 ? ((invoice.tax / invoice.total) * 100).toFixed(2) : "0.00";

  // Transform t2: cross-entity consistency validation
  if (
    taxTransaction.reference !== params.invoice_id &&
    taxTransaction.customer !== invoice.customer
  ) {
    auditWarnings.push("Tax transaction reference/customer does not match invoice");
  }
  const isReversed = taxTransaction.reversal !== null;

  // Transform t4: customer profile label
  const taxExemptLabel = deriveTaxExemptLabel(customer.tax_exempt);

  // Transform t5: reverse charge assessment
  const assessment = computeReverseChargeAssessment(
    taxIdsData,
    invoice.created,
    customer.tax_exempt,
  );

  // Format output
  const budget = getTokenBudget("detailed", ctx.env);
  const maxResults = getMaxResults("detailed");
  const total = taxLineItemsData.length;
  const shownCount = Math.min(total, maxResults);
  const contextLine =
    `Tax dispute audit for invoice ${params.invoice_id} — customer ${customer.name}, ` +
    `disputed tax: ${invoice.currency.toUpperCase()} ${(invoice.tax / 100).toFixed(2)}`;
  const sections = [
    `## Invoice Tax Summary\n${buildInvoiceSummaryKV(invoice, taxPct)}`,
    `## Tax Transaction Details\n${buildTaxTransactionKV(taxTransaction, isReversed)}`,
    `## Tax Line Items\n${buildTaxLineItemsTable(taxLineItemsData, maxResults)}`,
    `## Customer Profile\n${buildCustomerProfileKV(customer, taxExemptLabel)}`,
    `## VAT ID History at Invoice Time\n${buildVatIdHistoryTable(assessment.vat_ids_at_invoice_time, maxResults)}`,
    `## Reverse Charge Assessment\n${buildReverseChargeKV(assessment)}`,
  ];
  const content = `${contextLine}\n\n${sections.join("\n\n")}`;
  const { content: trimmed, pagination } = enforceTokenBudget(
    content,
    budget,
    total,
    shownCount,
    0,
  );

  const hints = buildHints(invoice, taxLineItemsData, assessment, auditWarnings, isReversed, degraded);

  return { content: trimmed, hints, pagination };
};

void TaxDisputeAuditInput;
