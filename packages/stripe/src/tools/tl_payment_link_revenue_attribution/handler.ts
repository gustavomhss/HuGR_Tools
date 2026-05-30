import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { StripeClient } from "../../adapter/client.js";
import { PaymentLinkRevenueAttributionInput } from "./schema.js";
import type {
  PaymentLinkRevenueAttributionParams,
  PaymentLinkData,
  CheckoutSessionData,
  AttributedRowBase,
  AttributedRow,
  DirectSummary,
} from "./types.js";
import { formatCSV } from "../../adapter/stripe-output.js";
import { enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/stripe-output.js";

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchPaymentLinks(
  ctx: ToolContext<StripeClient>,
  params: PaymentLinkRevenueAttributionParams,
): Promise<PaymentLinkData[]> {
  const all: PaymentLinkData[] = [];
  const qp: Record<string, string> = {
    "active": String(params.active_only ?? true),
    "limit": String(params.limit ?? 100),
  };
  let resp = await ctx.provider.get<{ data: PaymentLinkData[]; has_more: boolean }>(
    "/v1/payment_links",
    qp,
  );
  all.push(...resp.data);
  while (resp.has_more && resp.data.length > 0) {
    const lastId = resp.data[resp.data.length - 1]?.id;
    if (!lastId) break;
    resp = await ctx.provider.get<{ data: PaymentLinkData[]; has_more: boolean }>(
      "/v1/payment_links",
      { ...qp, "starting_after": lastId },
    );
    all.push(...resp.data);
  }
  return all;
}

async function fetchCheckoutSessions(
  ctx: ToolContext<StripeClient>,
  params: PaymentLinkRevenueAttributionParams,
): Promise<CheckoutSessionData[]> {
  const all: CheckoutSessionData[] = [];
  const qp: Record<string, string> = {
    "created[gte]": String(params.created_gte),
    "created[lte]": String(params.created_lte),
    "limit": String(params.limit ?? 100),
  };
  if (params.currency) qp["currency"] = params.currency;
  let resp = await ctx.provider.get<{ data: CheckoutSessionData[]; has_more: boolean }>(
    "/v1/checkout/sessions",
    qp,
  );
  all.push(...resp.data);
  while (resp.has_more && resp.data.length > 0) {
    const lastId = resp.data[resp.data.length - 1]?.id;
    if (!lastId) break;
    resp = await ctx.provider.get<{ data: CheckoutSessionData[]; has_more: boolean }>(
      "/v1/checkout/sessions",
      { ...qp, "starting_after": lastId },
    );
    all.push(...resp.data);
  }
  return all;
}

// ─── Transform helpers ───────────────────────────────────────────

function buildPaymentLinksMap(links: PaymentLinkData[]): Map<string, PaymentLinkData> {
  const map = new Map<string, PaymentLinkData>();
  for (const link of links) map.set(link.id, link);
  return map;
}

function filterCompleteSessions(
  sessions: CheckoutSessionData[],
  currency: string | null | undefined,
): CheckoutSessionData[] {
  return sessions.filter((s) => {
    if (s.status !== "complete") return false;
    if (currency != null && s.currency !== currency) return false;
    return true;
  });
}

function groupSessions(sessions: CheckoutSessionData[]): {
  attributedMap: Map<string, CheckoutSessionData[]>;
  directSessions: CheckoutSessionData[];
} {
  const attributedMap = new Map<string, CheckoutSessionData[]>();
  const directSessions: CheckoutSessionData[] = [];
  for (const session of sessions) {
    if (session.payment_link) {
      const arr = attributedMap.get(session.payment_link) ?? [];
      arr.push(session);
      attributedMap.set(session.payment_link, arr);
    } else {
      directSessions.push(session);
    }
  }
  return { attributedMap, directSessions };
}

function computeAttributedBase(
  attributedMap: Map<string, CheckoutSessionData[]>,
  linksMap: Map<string, PaymentLinkData>,
): AttributedRowBase[] {
  const rows: AttributedRowBase[] = [];
  for (const [linkId, sessions] of attributedMap) {
    const link = linksMap.get(linkId);
    const url = link?.url ?? "unknown - possibly inactive or deleted";
    const session_count = sessions.length;
    const revenue_total_cents = sessions.reduce((sum, s) => sum + (s.amount_total ?? 0), 0);
    const currencies = new Set(sessions.map((s) => s.currency));
    const currency =
      currencies.size === 1 ? (sessions[0]?.currency ?? "mixed") : "mixed";
    rows.push({ link_id: linkId, url, session_count, revenue_total_cents, currency });
  }
  return rows;
}

function computeDirectSummary(directSessions: CheckoutSessionData[]): DirectSummary {
  const direct_session_count = directSessions.length;
  const direct_revenue_total_cents = directSessions.reduce(
    (sum, s) => sum + (s.amount_total ?? 0),
    0,
  );
  const currencies = new Set(directSessions.map((s) => s.currency));
  const currency =
    currencies.size === 1
      ? (directSessions[0]?.currency ?? "mixed")
      : currencies.size === 0
        ? "-"
        : "mixed";
  return { direct_session_count, direct_revenue_total_cents, currency };
}

function deriveSharePct(value: number, total: number): number {
  return total > 0 ? parseFloat(((value / total) * 100).toFixed(1)) : 0;
}

// ─── Output helpers ──────────────────────────────────────────────

function buildAttributionTable(rows: AttributedRow[], maxResults: number): string {
  if (rows.length === 0) {
    return "## Payment Link Revenue Attribution\nNo payment-link-attributed sessions in this window.";
  }
  const shown = rows.slice(0, maxResults);
  const headers = ["Link ID", "URL", "Sessions", "Revenue (cents)", "Share %"];
  const csvRows: Record<string, string>[] = shown.map((r) => ({
    "Link ID": r.link_id,
    "URL": r.url,
    "Sessions": String(r.session_count),
    "Revenue (cents)": String(r.revenue_total_cents),
    "Share %": String(r.share_pct),
  }));
  return `## Payment Link Revenue Attribution\n${formatCSV(headers, csvRows)}`;
}

function buildDirectCheckoutSection(summary: DirectSummary, directSharePct: number): string {
  const lines = [
    `Sessions: ${String(summary.direct_session_count)}`,
    `Revenue (cents): ${String(summary.direct_revenue_total_cents)}`,
    `Currency: ${summary.currency}`,
    `Share %: ${String(directSharePct)}`,
  ];
  return `## Direct Checkout Revenue\n${lines.join("\n")}`;
}

function buildRevenueSummarySection(
  grandTotal: number,
  attributedTotal: number,
  directSharePct: number,
  totalSessions: number,
): string {
  const lines = [
    `Grand Total (cents): ${String(grandTotal)}`,
    `Attributed Total (cents): ${String(attributedTotal)}`,
    `Direct Share %: ${String(directSharePct)}`,
    `Total Completed Sessions: ${String(totalSessions)}`,
  ];
  return `## Revenue Summary\n${lines.join("\n")}`;
}

// ─── Hints helper ────────────────────────────────────────────────

function buildHints(
  rows: AttributedRow[],
  directSharePct: number,
  grandTotal: number,
): string[] {
  const hints: string[] = [
    "All revenue amounts are in the smallest currency unit (e.g., cents for USD). Divide by 100 for human-readable display.",
    "Only CheckoutSessions with status='complete' are counted. Open, expired, and other non-complete sessions are excluded from all revenue totals.",
    "Sessions without a payment_link field (null) are classified as direct checkout revenue — these originated from a direct integration or hosted payment page, not a PaymentLink URL.",
  ];
  if (rows.length === 0) {
    hints.push(
      "No payment-link-attributed sessions found in this window. Verify that the payment links are active and receiving traffic, and that the date range (UNIX timestamps) covers the expected period.",
    );
  }
  if (directSharePct > 80) {
    hints.push(
      `${String(directSharePct)}% of revenue originated from direct checkout (not payment links) in this window. Payment links contribute a minority of conversions.`,
    );
  }
  if (rows.some((r) => r.url === "unknown - possibly inactive or deleted")) {
    hints.push(
      "Some sessions reference payment link IDs not found in the current active link list. These may be inactive or deleted payment links that still drove historical revenue.",
    );
  }
  if (grandTotal === 0) {
    hints.push(
      "No completed checkout sessions found in the specified window. Verify the UNIX timestamps are correct and that completed sessions exist in this date range.",
    );
  }
  return hints;
}

// ─── Handler ─────────────────────────────────────────────────────

export const paymentLinkRevenueAttributionHandler = async (rawParams: Record<string, unknown>, ctx: ToolContext<StripeClient>): Promise<ToolResult> => {
  const params = rawParams as unknown as PaymentLinkRevenueAttributionParams;

  // Step 1: Fetch (Tier B — 2 parallel CRITICAL calls)
  const [r1, r2] = await Promise.allSettled([
    fetchPaymentLinks(ctx, params),
    fetchCheckoutSessions(ctx, params),
  ]);

  if (r1.status === "rejected") throw r1.reason as Error;
  if (r2.status === "rejected") throw r2.reason as Error;

  const paymentLinks = r1.value;
  const checkoutSessions = r2.value;

  // Step 2: Transform (t1–t6)
  const linksMap = buildPaymentLinksMap(paymentLinks);
  const completeSessions = filterCompleteSessions(checkoutSessions, params.currency);
  const { attributedMap, directSessions } = groupSessions(completeSessions);
  const baseRows = computeAttributedBase(attributedMap, linksMap);
  const directSummary = computeDirectSummary(directSessions);
  const attributedTotal = baseRows.reduce((sum, r) => sum + r.revenue_total_cents, 0);
  const grandTotal = attributedTotal + directSummary.direct_revenue_total_cents;
  const directSharePct = deriveSharePct(directSummary.direct_revenue_total_cents, grandTotal);
  const attributedRows: AttributedRow[] = baseRows
    .map((r) => ({ ...r, share_pct: deriveSharePct(r.revenue_total_cents, grandTotal) }))
    .sort((a, b) => b.revenue_total_cents - a.revenue_total_cents);
  const totalSessions = completeSessions.length;

  // Step 3: Format output
  const budget = getTokenBudget("concise", ctx.env);
  const maxResults = getMaxResults("concise");
  const contextLine = `Showing revenue attribution from ${String(params.created_gte)} to ${String(params.created_lte)} — ${String(totalSessions)} completed sessions, ${String(grandTotal)} cents total revenue`;
  const content = [
    contextLine,
    buildAttributionTable(attributedRows, maxResults),
    buildDirectCheckoutSection(directSummary, directSharePct),
    buildRevenueSummarySection(grandTotal, attributedTotal, directSharePct, totalSessions),
  ].join("\n\n");

  const shownRows = Math.min(attributedRows.length, maxResults);
  const { content: trimmed, pagination } = enforceTokenBudget(
    content, budget, attributedRows.length + 1, shownRows + 1, 0,
  );

  // Step 4: Hints
  const hints = buildHints(attributedRows, directSharePct, grandTotal);

  return { content: trimmed, hints, pagination };
};

void PaymentLinkRevenueAttributionInput;
