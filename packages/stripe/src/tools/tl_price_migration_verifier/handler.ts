import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { StripeClient } from "../../adapter/client.js";
import { PriceMigrationVerifierInput } from "./schema.js";
import type {
  PriceMigrationVerifierParams,
  Subscription,
  Price,
  Invoice,
  MigratedSubscription,
  ExceptionSubscription,
  MigrationSummary,
  SampleInvoice,
  InvoiceVerification,
} from "./types.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/stripe-output.js";
import { noDataError, validateRequiredString} from "../../adapter/stripe-errors.js";

// ─── Response envelopes ───────────────────────────────────────────

interface SubscriptionListResponse {
  data: Subscription[];
  has_more: boolean;
}

interface InvoiceListResponse {
  data: Invoice[];
  has_more: boolean;
}

// ─── Fetch helpers ────────────────────────────────────────────────

async function fetchNewPriceSubscriptions(
  ctx: ToolContext<StripeClient>,
  params: PriceMigrationVerifierParams,
): Promise<SubscriptionListResponse> {
  return ctx.provider.get<SubscriptionListResponse>("/v1/subscriptions", {
    price: params.new_price_id,
    limit: String(params.limit ?? 20),
    "expand[]": "data.items",
  });
}

async function fetchOldPriceSubscriptions(
  ctx: ToolContext<StripeClient>,
  params: PriceMigrationVerifierParams,
): Promise<SubscriptionListResponse> {
  return ctx.provider.get<SubscriptionListResponse>("/v1/subscriptions", {
    price: params.old_price_id,
    limit: String(params.limit ?? 20),
  });
}

async function fetchNewPrice(
  ctx: ToolContext<StripeClient>,
  params: PriceMigrationVerifierParams,
): Promise<Price> {
  return ctx.provider.get<Price>(`/v1/prices/${params.new_price_id}`, {});
}

async function fetchSampleInvoices(
  ctx: ToolContext<StripeClient>,
  params: PriceMigrationVerifierParams,
  subscriptionId: string,
): Promise<InvoiceListResponse> {
  return ctx.provider.get<InvoiceListResponse>("/v1/invoices", {
    subscription: subscriptionId,
    limit: String(params.invoice_sample_limit ?? 3),
    "expand[]": "data.lines",
  });
}

// ─── Compute / Derive helpers ─────────────────────────────────────

function extractMigratedSubscriptions(
  data: Subscription[],
  newPriceId: string,
): MigratedSubscription[] {
  return data
    .map(sub => ({
      id: sub.id,
      customer: sub.customer,
      status: sub.status,
      current_period_end: sub.current_period_end,
      price_id: sub.items?.data[0]?.price?.id ?? "",
      created: sub.created,
    }))
    .filter(sub => sub.price_id === newPriceId)
    .sort((a, b) => b.created - a.created);
}

function extractExceptionSubscriptions(data: Subscription[]): ExceptionSubscription[] {
  return data
    .map(sub => ({
      id: sub.id,
      customer: sub.customer,
      status: sub.status,
      current_period_end: sub.current_period_end,
      created: sub.created,
    }))
    .sort((a, b) => b.created - a.created);
}

function computeMigrationSummary(
  migrated: MigratedSubscription[],
  exceptions: ExceptionSubscription[],
  hasMoreMigrated: boolean,
  hasMoreExceptions: boolean,
  params: PriceMigrationVerifierParams,
): MigrationSummary {
  const total = migrated.length + exceptions.length;
  return {
    total_migrated: migrated.length,
    total_exceptions: exceptions.length,
    total_inspected: total,
    success_rate: (migrated.length / Math.max(total, 1) * 100).toFixed(1) + "%",
    old_price_id: params.old_price_id,
    new_price_id: params.new_price_id,
    has_more_migrated: hasMoreMigrated,
    has_more_exceptions: hasMoreExceptions,
  };
}

function extractSampleInvoices(data: Invoice[]): SampleInvoice[] {
  return data
    .map(inv => ({
      id: inv.id,
      subscription: inv.subscription,
      customer: inv.customer,
      amount_due: inv.amount_due,
      currency: inv.currency,
      status: inv.status,
      line_items: inv.lines.data.map(l => ({
        price_id: l.price?.id ?? null,
        quantity: l.quantity,
        amount: l.amount,
      })),
      created: inv.created,
    }))
    .sort((a, b) => b.created - a.created);
}

function computeInvoiceVerification(
  invoices: SampleInvoice[],
  priceDetail: Price | null,
  newPriceId: string,
): InvoiceVerification[] {
  return invoices.map(inv => {
    if (priceDetail === null) {
      return {
        invoice_id: inv.id,
        subscription: inv.subscription,
        amount_due: inv.amount_due,
        expected_amount: null,
        currency: inv.currency,
        status: inv.status,
        price_match: "UNKNOWN",
      };
    }
    const expected = inv.line_items
      .filter(l => l.price_id === newPriceId)
      .reduce((sum, l) => sum + l.quantity * priceDetail.unit_amount, 0);
    return {
      invoice_id: inv.id,
      subscription: inv.subscription,
      amount_due: inv.amount_due,
      expected_amount: expected,
      currency: inv.currency,
      status: inv.status,
      price_match: inv.amount_due === expected,
    };
  });
}

function buildContent(
  summary: MigrationSummary,
  exceptions: ExceptionSubscription[],
  migrated: MigratedSubscription[],
  invVerif: InvoiceVerification[],
): string {
  const contextLine = `Migration ${summary.old_price_id} → ${summary.new_price_id}: ${summary.total_migrated} migrated, ${summary.total_exceptions} exceptions (${summary.success_rate} success rate)`;
  const summaryKV = [
    `Old Price ID: ${summary.old_price_id}`,
    `New Price ID: ${summary.new_price_id}`,
    `Total Migrated: ${summary.total_migrated}`,
    `Total Exceptions: ${summary.total_exceptions}`,
    `Total Inspected: ${summary.total_inspected}`,
    `Success Rate: ${summary.success_rate}`,
  ].join("\n");

  const excHeaders = ["subscription_id", "customer_id", "status", "current_period_end"];
  const excRows: Record<string, string>[] = exceptions.map(s => ({
    "subscription_id": s.id,
    "customer_id": s.customer,
    "status": s.status,
    "current_period_end": String(s.current_period_end),
  }));

  const migHeaders = ["subscription_id", "customer_id", "status", "price_id", "current_period_end"];
  const migRows: Record<string, string>[] = migrated.map(s => ({
    "subscription_id": s.id,
    "customer_id": s.customer,
    "status": s.status,
    "price_id": s.price_id,
    "current_period_end": String(s.current_period_end),
  }));

  const invHeaders = ["invoice_id", "subscription_id", "amount_due", "expected_amount", "currency", "status", "price_match"];
  const invRows: Record<string, string>[] = invVerif.map(inv => ({
    "invoice_id": inv.invoice_id,
    "subscription_id": inv.subscription,
    "amount_due": String(inv.amount_due),
    "expected_amount": inv.expected_amount !== null ? String(inv.expected_amount) : "UNKNOWN",
    "currency": inv.currency,
    "status": inv.status,
    "price_match": String(inv.price_match),
  }));

  return [
    contextLine,
    "",
    "## Migration Summary",
    summaryKV,
    "",
    "## Exception Subscriptions (Still on Old Price)",
    excRows.length > 0 ? formatCSV(excHeaders, excRows) : "(none)",
    "",
    "## Successfully Migrated Subscriptions",
    migRows.length > 0 ? formatCSV(migHeaders, migRows) : "(none)",
    "",
    "## Invoice Verification Sample",
    invRows.length > 0 ? formatCSV(invHeaders, invRows) : "(none)",
  ].join("\n");
}

function buildHints(
  summary: MigrationSummary,
  invVerif: InvoiceVerification[],
  degraded: string[],
): string[] {
  const hints: string[] = [
    "Subscription statuses: active, past_due, canceled, unpaid, trialing, paused.",
    "Invoice amounts are in the smallest currency unit (e.g., cents for USD — divide by 100 for display).",
    "A subscription in exceptions is still billed at the old price; manual intervention or re-scheduling may be required.",
    "Invoice verification samples only the first migrated subscription; re-run with a specific customer_id to verify individual accounts.",
  ];
  if (summary.total_exceptions > 0) {
    hints.push(`${summary.total_exceptions} subscription(s) still on the old price — migration is incomplete for these accounts.`);
  }
  if (summary.total_migrated === 0) {
    hints.push("No subscriptions found on new price — migration may not have run yet or new_price_id is incorrect.");
  }
  if (summary.has_more_migrated) {
    hints.push("More migrated subscriptions exist beyond the current limit; increase limit parameter to inspect the full cohort.");
  }
  if (invVerif.some(inv => inv.price_match === false)) {
    hints.push("One or more sampled invoices show amount mismatches — verify billing cycle alignment or proration settings.");
  }
  if (degraded.length > 0) {
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable`);
  }
  return hints;
}

// ─── Handler ─────────────────────────────────────────────────────

export const priceMigrationVerifierHandler = async (rawParams: Record<string, unknown>, ctx: ToolContext<StripeClient>): Promise<ToolResult> => {
  const p = rawParams as Record<string, unknown>;
  validateRequiredString(p, "old_price_id");
  validateRequiredString(p, "new_price_id");
  const params = rawParams as unknown as PriceMigrationVerifierParams;

  // Step 1a: Fetch c1, c2, c3 in parallel
  const [r1, r2, r3] = await Promise.allSettled([
    fetchNewPriceSubscriptions(ctx, params),
    fetchOldPriceSubscriptions(ctx, params),
    fetchNewPrice(ctx, params),
  ]);

  if (r1.status === "rejected") throw r1.reason;

  const newPriceSubs = r1.value;
  const oldPriceSubs = r2.status === "fulfilled" ? r2.value : { data: [], has_more: false };
  const priceDetail = r3.status === "fulfilled" ? r3.value : null;
  const degraded: string[] = [];
  if (r2.status === "rejected") degraded.push("OldPriceSubscriptions");
  if (r3.status === "rejected") degraded.push("Price");

  // Step 1b: Fetch c4 (depends on c1)
  let invoicesList: InvoiceListResponse = { data: [], has_more: false };
  if (newPriceSubs.data.length > 0) {
    const [r4] = await Promise.allSettled([
      fetchSampleInvoices(ctx, params, newPriceSubs.data[0]!.id),
    ]);
    if (r4.status === "fulfilled") {
      invoicesList = r4.value;
    } else {
      degraded.push("Invoice");
    }
  }

  // Step 2: Transform
  const migratedSubs = extractMigratedSubscriptions(newPriceSubs.data, params.new_price_id);
  const exceptionSubs = extractExceptionSubscriptions(oldPriceSubs.data);

  if (migratedSubs.length === 0 && exceptionSubs.length === 0 && degraded.length === 0) {
    throw noDataError("Subscription", `migration from ${params.old_price_id} to ${params.new_price_id}`);
  }

  const summary = computeMigrationSummary(
    migratedSubs, exceptionSubs,
    newPriceSubs.has_more, oldPriceSubs.has_more,
    params,
  );
  const sampleInvoices = extractSampleInvoices(invoicesList.data);
  const invoiceVerification = computeInvoiceVerification(sampleInvoices, priceDetail, params.new_price_id);

  // Step 3: Format output
  const budget = getTokenBudget("concise", ctx.env);
  const maxResults = getMaxResults("concise");
  const total = migratedSubs.length + exceptionSubs.length;
  const shownMigrated = migratedSubs.slice(0, maxResults);
  const shownExceptions = exceptionSubs.slice(0, maxResults);
  const content = buildContent(summary, shownExceptions, shownMigrated, invoiceVerification);
  const shown = shownMigrated.length + shownExceptions.length;
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, total, shown, 0);

  // Step 4: Hints
  const hints = buildHints(summary, invoiceVerification, degraded);

  return { content: trimmed, hints, pagination };
};

void PriceMigrationVerifierInput;
