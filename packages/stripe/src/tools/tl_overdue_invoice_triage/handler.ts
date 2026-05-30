import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { StripeClient } from "../../adapter/client.js";
import { OverdueInvoiceTriageInput } from "./schema.js";
import type {
  OverdueInvoiceTriageParams,
  InvoiceRaw,
  SubscriptionData,
  CustomerData,
  EnrichedInvoice,
  ScoredInvoice,
  ActionBuckets,
  TriageSummary,
  DunningPosition,
  SubscriptionHealth,
  CustomerValue,
} from "./types.js";
import { formatCSV } from "../../adapter/stripe-output.js";
import { enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/stripe-output.js";
import { noDataError } from "../../adapter/stripe-errors.js";

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchInvoices(
  ctx: ToolContext<StripeClient>,
  params: OverdueInvoiceTriageParams,
): Promise<{ data: InvoiceRaw[]; has_more: boolean }> {
  const qp: Record<string, string> = {
    status: "open",
    limit: String(params.limit ?? 20),
  };
  if (params.due_date_before != null) qp["due_date[lte]"] = String(params.due_date_before);
  if (params.customer_id != null) qp["customer"] = params.customer_id;
  return ctx.provider.get<{ data: InvoiceRaw[]; has_more: boolean }>("/v1/invoices", qp);
}

async function fetchSubscription(
  ctx: ToolContext<StripeClient>,
  subscriptionId: string,
): Promise<SubscriptionData | null> {
  try {
    return await ctx.provider.get<SubscriptionData>(`/v1/subscriptions/${subscriptionId}`, {});
  } catch {
    return null;
  }
}

async function fetchCustomer(
  ctx: ToolContext<StripeClient>,
  customerId: string,
): Promise<CustomerData | null> {
  try {
    return await ctx.provider.get<CustomerData>(`/v1/customers/${customerId}`, {});
  } catch {
    return null;
  }
}

// ─── Enrich helpers ──────────────────────────────────────────────

async function enrichInvoices(
  ctx: ToolContext<StripeClient>,
  invoices: InvoiceRaw[],
): Promise<EnrichedInvoice[]> {
  const tasks = invoices.map(async (invoice): Promise<EnrichedInvoice> => {
    const [subResult, custResult] = await Promise.allSettled([
      invoice.subscription != null
        ? fetchSubscription(ctx, invoice.subscription)
        : Promise.resolve(null),
      fetchCustomer(ctx, invoice.customer),
    ]);
    const subscription = subResult.status === "fulfilled" ? subResult.value : null;
    const customer = custResult.status === "fulfilled" ? custResult.value : null;
    return {
      id: invoice.id,
      status: invoice.status,
      amount_due: invoice.amount_due,
      currency: invoice.currency,
      due_date: invoice.due_date,
      customer_id: invoice.customer,
      subscription_id: invoice.subscription,
      collection_method: invoice.collection_method,
      attempt_count: invoice.attempt_count,
      next_payment_attempt: invoice.next_payment_attempt,
      number: invoice.number,
      created: invoice.created,
      subscription,
      customer,
    };
  });
  const results = await Promise.allSettled(tasks);
  return results
    .filter((r): r is PromiseFulfilledResult<EnrichedInvoice> => r.status === "fulfilled")
    .map((r) => r.value);
}

// ─── Compute helpers ─────────────────────────────────────────────

function computeDunningPosition(
  attempt_count: number,
  next_payment_attempt: number | null,
): DunningPosition {
  if (attempt_count === 0) return "not_attempted";
  if (attempt_count >= 1 && next_payment_attempt !== null) return "in_dunning";
  return "dunning_exhausted";
}

function computeSubscriptionHealth(subscription: SubscriptionData | null): SubscriptionHealth {
  if (subscription === null) return "no_subscription";
  if (subscription.status === "active") return "healthy";
  if (subscription.status === "past_due") return "at_risk";
  if (["canceled", "unpaid", "incomplete_expired"].includes(subscription.status)) return "churned";
  return "no_subscription";
}

function computeCustomerValue(amountDue: number): CustomerValue {
  if (amountDue >= 10000) return "high";
  if (amountDue >= 1000) return "medium";
  return "low";
}

function scoreInvoice(invoice: EnrichedInvoice): ScoredInvoice {
  return {
    ...invoice,
    dunning_position: computeDunningPosition(invoice.attempt_count, invoice.next_payment_attempt),
    subscription_health: computeSubscriptionHealth(invoice.subscription),
    customer_value: computeCustomerValue(invoice.amount_due),
  };
}

// ─── Group and aggregate helpers ─────────────────────────────────

function groupIntoBuckets(scored: ScoredInvoice[]): ActionBuckets {
  const ESCALATE: ScoredInvoice[] = [];
  const WRITE_OFF_CANDIDATE: ScoredInvoice[] = [];
  const RETRY: ScoredInvoice[] = [];
  for (const inv of scored) {
    if (
      inv.dunning_position === "dunning_exhausted" &&
      (inv.customer_value === "high" || inv.subscription_health === "churned")
    ) {
      ESCALATE.push(inv);
    } else if (
      inv.dunning_position === "dunning_exhausted" &&
      inv.customer_value !== "high" &&
      inv.subscription_health !== "churned"
    ) {
      WRITE_OFF_CANDIDATE.push(inv);
    } else {
      RETRY.push(inv);
    }
  }
  const sortDesc = (a: ScoredInvoice, b: ScoredInvoice) => b.amount_due - a.amount_due;
  ESCALATE.sort(sortDesc);
  RETRY.sort(sortDesc);
  WRITE_OFF_CANDIDATE.sort(sortDesc);
  return { ESCALATE, RETRY, WRITE_OFF_CANDIDATE };
}

function formatAmount(cents: number, currency: string): string {
  const fmt = new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return `$${fmt.format(cents / 100)} ${currency.toUpperCase()}`;
}

function computeTriageSummary(buckets: ActionBuckets, currency: string): TriageSummary {
  const all = [...buckets.ESCALATE, ...buckets.RETRY, ...buckets.WRITE_OFF_CANDIDATE];
  const sum = (arr: ScoredInvoice[]) => arr.reduce((s, i) => s + i.amount_due, 0);
  const escalate_amount_cents = sum(buckets.ESCALATE);
  const retry_amount_cents = sum(buckets.RETRY);
  const write_off_amount_cents = sum(buckets.WRITE_OFF_CANDIDATE);
  const total_overdue_amount_cents = sum(all);
  return {
    total_overdue_count: all.length,
    total_overdue_amount_cents,
    total_overdue_amount: formatAmount(total_overdue_amount_cents, currency),
    escalate_count: buckets.ESCALATE.length,
    escalate_amount_cents,
    escalate_amount: formatAmount(escalate_amount_cents, currency),
    retry_count: buckets.RETRY.length,
    retry_amount_cents,
    retry_amount: formatAmount(retry_amount_cents, currency),
    write_off_count: buckets.WRITE_OFF_CANDIDATE.length,
    write_off_amount_cents,
    write_off_amount: formatAmount(write_off_amount_cents, currency),
  };
}

// ─── Output builders ─────────────────────────────────────────────

function buildKVSection(summary: TriageSummary): string {
  return [
    "## AR Aging Summary",
    `Total Overdue: ${summary.total_overdue_count} invoices (${summary.total_overdue_amount})`,
    `Escalate: ${summary.escalate_count} (${summary.escalate_amount})`,
    `Retry: ${summary.retry_count} (${summary.retry_amount})`,
    `Write-Off Candidates: ${summary.write_off_count} (${summary.write_off_amount})`,
  ].join("\n");
}

function formatDunningPosition(pos: DunningPosition): string {
  if (pos === "not_attempted") return "Not Attempted";
  if (pos === "in_dunning") return "In Dunning";
  return "Exhausted";
}

function formatSubscriptionHealth(health: SubscriptionHealth): string {
  if (health === "healthy") return "Healthy";
  if (health === "at_risk") return "At Risk";
  if (health === "churned") return "Churned";
  return "None";
}

function buildBucketTable(title: string, invoices: ScoredInvoice[]): string {
  if (invoices.length === 0) return `## ${title}\n(none)`;
  const headers = ["Invoice", "Customer", "Amount Due", "Dunning Position", "Subscription Health", "Due Date"];
  const rows: Record<string, string>[] = invoices.map((inv) => ({
    "Invoice": inv.number ?? inv.id,
    "Customer": inv.customer?.name ?? inv.customer_id,
    "Amount Due": formatAmount(inv.amount_due, inv.currency),
    "Dunning Position": formatDunningPosition(inv.dunning_position),
    "Subscription Health": formatSubscriptionHealth(inv.subscription_health),
    "Due Date": inv.due_date != null ? (new Date(inv.due_date * 1000).toISOString().split("T")[0] ?? "N/A") : "N/A",
  }));
  return `## ${title}\n${formatCSV(headers, rows)}`;
}

// ─── Handler ─────────────────────────────────────────────────────

export const overdueInvoiceTriageHandler = async (rawParams: Record<string, unknown>, ctx: ToolContext<StripeClient>): Promise<ToolResult> => {
  const params = rawParams as unknown as OverdueInvoiceTriageParams;

  // Step 1: Fetch invoices (CRITICAL — c1)
  const invoiceResponse = await fetchInvoices(ctx, params);
  const allInvoices = invoiceResponse.data;

  // Step 2: Filter to genuinely past-due (t1)
  const now = Math.floor(Date.now() / 1000);
  const overdueInvoices = allInvoices.filter(
    (inv) => inv.due_date !== null && inv.due_date < now && inv.status === "open",
  );

  if (overdueInvoices.length === 0) {
    // No overdue invoices — return clean triage report
    const openCount = allInvoices.length;
    const content = [
      `Showing 0 overdue open invoices — ${openCount} open invoice(s) found but none are past due`,
      "",
      "## AR Aging Summary",
      "Total Overdue: 0 invoices ($0.00)",
      "Escalate: 0 ($0.00)",
      "Retry: 0 ($0.00)",
      "Write-Off Candidates: 0 ($0.00)",
      "",
      "## Open Invoices (Not Yet Overdue)",
      openCount > 0
        ? `${openCount} open invoice(s) found but their due dates have not yet passed.`
        : "No open invoices found.",
    ].join("\n");
    const hints = [
      "No overdue invoices found. All open invoices have due dates in the future or no due date set.",
      "Invoice status 'open' includes all outstanding invoices not yet paid, voided, or marked uncollectible.",
      "Invoices without a due_date (null) are excluded from the overdue filter.",
    ];
    return { content, hints };
  }

  // Step 3: Enrich per-invoice (t2 — c2+c3 per invoice)
  const enrichedInvoices = await enrichInvoices(ctx, overdueInvoices);

  // Step 4: Score derived fields (t3)
  const scoredInvoices = enrichedInvoices.map(scoreInvoice);

  // Step 5: Group into action buckets (t4)
  const actionBuckets = groupIntoBuckets(scoredInvoices);

  // Step 6: Aggregate summary (t5)
  const currency = overdueInvoices[0]?.currency ?? "usd";
  const summary = computeTriageSummary(actionBuckets, currency);

  // Step 7: Format output
  const budget = getTokenBudget("concise", ctx.env);
  const maxResults = getMaxResults("concise");
  const total = summary.total_overdue_count;
  const shownEscalate = actionBuckets.ESCALATE.slice(0, maxResults);
  const shownRetry = actionBuckets.RETRY.slice(0, maxResults);
  const shownWriteOff = actionBuckets.WRITE_OFF_CANDIDATE.slice(0, maxResults);
  const totalShown = shownEscalate.length + shownRetry.length + shownWriteOff.length;

  const contextLine = `Showing ${total} overdue open invoices totaling ${summary.total_overdue_amount} — ${summary.escalate_count} to escalate, ${summary.retry_count} to retry, ${summary.write_off_count} write-off candidates.`;
  const content = [
    contextLine,
    buildKVSection(summary),
    buildBucketTable("Escalate — Immediate Action Required", shownEscalate),
    buildBucketTable("Retry — Dunning In Progress or Not Yet Attempted", shownRetry),
    buildBucketTable("Write-Off Candidates — Dunning Exhausted", shownWriteOff),
  ].join("\n\n");

  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, total, totalShown, 0);

  // Step 8: Hints
  const hints: string[] = [
    "Invoice status 'open' includes all outstanding invoices not yet paid, voided, or marked uncollectible.",
    "attempt_count is the number of automatic payment collection attempts Stripe has made on this invoice.",
    "next_payment_attempt being null on an open invoice means Stripe's automatic retry schedule is exhausted.",
    "collection_method 'send_invoice' invoices are not retried automatically — they rely on customer self-payment.",
    "Subscription statuses: active (healthy), past_due (payment failing but retrying), unpaid (retries exhausted), canceled (terminated), trialing (free trial).",
    "amount_due is expressed in the smallest currency unit (cents for USD). Divide by 100 for display.",
  ];

  if (actionBuckets.ESCALATE.length > 0) {
    hints.push(
      `${summary.escalate_count} high-value or churned-subscription invoices require immediate manual escalation, totaling ${summary.escalate_amount}.`,
    );
  }
  if (actionBuckets.WRITE_OFF_CANDIDATE.length > 0) {
    hints.push(
      `${summary.write_off_count} invoices have exhausted Stripe's retry schedule and are candidates for marking uncollectible via POST /v1/invoices/{invoice}/mark_uncollectible.`,
    );
  }
  if (summary.total_overdue_amount_cents > 1000000) {
    hints.push(
      "Total AR exposure exceeds $10,000. Consider initiating an expedited outreach campaign for the highest-value open invoices.",
    );
  }
  if (enrichedInvoices.some((inv) => inv.subscription === null)) {
    hints.push(
      "Some invoices have no linked subscription — these are likely one-off or manual invoices and require individual review for appropriate collection action.",
    );
  }

  return { content: trimmed, hints, pagination };
};

void OverdueInvoiceTriageInput;
