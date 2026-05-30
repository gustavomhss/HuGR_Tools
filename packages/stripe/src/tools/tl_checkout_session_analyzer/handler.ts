import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { StripeClient } from "../../adapter/client.js";
import { CheckoutSessionAnalyzerInput } from "./schema.js";
import type {
  CheckoutSessionAnalyzerParams,
  CheckoutSession,
  Customer,
  EnrichedSession,
  CustomerGroup,
  SpikeStats,
  ConversionStats,
  StripeListResponse,
} from "./types.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/stripe-output.js";
import { noDataError, validateRequiredString} from "../../adapter/stripe-errors.js";

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchCheckoutSessions(
  ctx: ToolContext<StripeClient>,
  params: CheckoutSessionAnalyzerParams,
): Promise<StripeListResponse<CheckoutSession>> {
  const qp: Record<string, string> = {
    "created[gte]": params.time_from,
    "created[lte]": params.time_to,
    "limit": String(params.limit ?? 100),
  };
  if (params.mode === "spike") qp["status"] = "expired";
  return ctx.provider.get<StripeListResponse<CheckoutSession>>("/v1/checkout/sessions", qp);
}

async function fetchCustomers(
  ctx: ToolContext<StripeClient>,
  params: CheckoutSessionAnalyzerParams,
): Promise<StripeListResponse<Customer>> {
  const qp: Record<string, string> = {
    "created[gte]": params.time_from,
    "created[lte]": params.time_to,
    "limit": String(params.limit ?? 100),
  };
  return ctx.provider.get<StripeListResponse<Customer>>("/v1/customers", qp);
}

async function fetchCompletedSessions(
  ctx: ToolContext<StripeClient>,
  params: CheckoutSessionAnalyzerParams,
): Promise<StripeListResponse<CheckoutSession>> {
  const qp: Record<string, string> = {
    "created[gte]": params.time_from,
    "created[lte]": params.time_to,
    "status": "complete",
    "limit": String(params.limit ?? 100),
  };
  return ctx.provider.get<StripeListResponse<CheckoutSession>>("/v1/checkout/sessions", qp);
}

// ─── Compute helpers ─────────────────────────────────────────────

function buildCustomerMap(customers: Customer[]): Map<string, Customer> {
  const map = new Map<string, Customer>();
  for (const c of customers) map.set(c.id, c);
  return map;
}

function enrichSessions(
  sessions: CheckoutSession[],
  customerMap: Map<string, Customer>,
): EnrichedSession[] {
  return sessions.map((s) => ({
    ...s,
    customer_email: s.customer != null ? (customerMap.get(s.customer)?.email ?? null) : null,
    customer_name: s.customer != null ? (customerMap.get(s.customer)?.name ?? "Guest") : "Guest",
    customer_is_new: s.customer != null ? customerMap.has(s.customer) : false,
  }));
}

function buildCustomerGroups(enrichedSessions: EnrichedSession[], complaintIds: string[]): CustomerGroup[] {
  const groupMap = new Map<string, CustomerGroup>();
  for (const s of enrichedSessions) {
    const key = s.customer_email ?? "Guest";
    const existing = groupMap.get(key);
    if (existing) {
      existing.session_count++;
      if (s.created < existing.first_created) existing.first_created = s.created;
      if (s.created > existing.last_created) existing.last_created = s.created;
    } else {
      groupMap.set(key, {
        email: s.customer_email ?? "Guest",
        customer_id: s.customer ?? "unknown",
        session_count: 1,
        first_created: s.created,
        last_created: s.created,
        is_complaint: s.customer != null && complaintIds.includes(s.customer),
      });
    }
  }
  return Array.from(groupMap.values())
    .sort((a, b) => b.session_count - a.session_count || a.first_created - b.first_created);
}

function computeSpikeStats(
  enrichedSessions: EnrichedSession[],
  completedData: CheckoutSession[],
  complaintIds: string[],
): SpikeStats {
  const expired_count = enrichedSessions.length;
  const completed_count = completedData.length;
  const total_count = expired_count + completed_count;
  const expiry_rate_pct = total_count > 0
    ? parseFloat((expired_count / total_count * 100).toFixed(1))
    : 0.0;
  const customer_groups = buildCustomerGroups(enrichedSessions, complaintIds);
  const complaint_match_count = complaintIds.length > 0
    ? enrichedSessions.filter((s) => complaintIds.includes(s.customer ?? "")).length
    : null;
  return { expired_count, completed_count, total_count, expiry_rate_pct, customer_groups, complaint_match_count };
}

function computeConversionStats(enrichedSessions: EnrichedSession[]): ConversionStats {
  const total = enrichedSessions.length;
  const complete_count = enrichedSessions.filter((s) => s.status === "complete").length;
  const expired_count = enrichedSessions.filter((s) => s.status === "expired").length;
  const open_count = enrichedSessions.filter((s) => s.status === "open").length;
  const conversion_rate_pct = total > 0
    ? parseFloat((complete_count / total * 100).toFixed(1))
    : 0.0;
  const newSess = enrichedSessions.filter((s) => s.customer_is_new);
  const retSess = enrichedSessions.filter((s) => !s.customer_is_new);
  const new_complete = newSess.filter((s) => s.status === "complete").length;
  const new_expired = newSess.filter((s) => s.status === "expired").length;
  const new_open = newSess.filter((s) => s.status === "open").length;
  const returning_complete = retSess.filter((s) => s.status === "complete").length;
  const returning_expired = retSess.filter((s) => s.status === "expired").length;
  const returning_open = retSess.filter((s) => s.status === "open").length;
  const new_conversion_rate_pct = newSess.length > 0
    ? parseFloat((new_complete / newSess.length * 100).toFixed(1))
    : 0.0;
  const returning_conversion_rate_pct = retSess.length > 0
    ? parseFloat((returning_complete / retSess.length * 100).toFixed(1))
    : 0.0;
  return {
    total, complete_count, expired_count, open_count, conversion_rate_pct,
    new_total: newSess.length, new_complete, new_expired, new_open, new_conversion_rate_pct,
    returning_total: retSess.length, returning_complete, returning_expired, returning_open,
    returning_conversion_rate_pct,
  };
}

// ─── Output builders ─────────────────────────────────────────────

function buildSpikeOverview(stats: SpikeStats): string {
  const lines = [
    `Mode: spike`,
    `Expired Sessions: ${stats.expired_count}`,
    `Completed Sessions: ${stats.completed_count}`,
    `Total Sessions: ${stats.total_count}`,
    `Expiry Rate: ${stats.expiry_rate_pct}%`,
    `Complaint Matches: ${stats.complaint_match_count ?? "N/A"}`,
  ];
  return `## Analysis Overview\n${lines.join("\n")}`;
}

function buildCustomerGroupsSection(
  groups: CustomerGroup[],
  maxResults: number,
): { content: string; total: number; shown: number } {
  if (groups.length === 0) {
    return { content: "## Customer Session Groups\nNo customer groups found.", total: 0, shown: 0 };
  }
  const shown = groups.slice(0, maxResults);
  const headers = ["Customer Email", "Customer ID", "Session Count", "First Session (UTC)", "Last Session (UTC)", "Complaint Match"];
  const rows: Record<string, string>[] = shown.map((g) => ({
    "Customer Email": g.email,
    "Customer ID": g.customer_id,
    "Session Count": String(g.session_count),
    "First Session (UTC)": new Date(g.first_created * 1000).toISOString(),
    "Last Session (UTC)": new Date(g.last_created * 1000).toISOString(),
    "Complaint Match": g.is_complaint ? "Yes" : "No",
  }));
  return {
    content: `## Customer Session Groups\n${formatCSV(headers, rows)}`,
    total: groups.length,
    shown: shown.length,
  };
}

function buildConversionOverview(stats: ConversionStats): string {
  const lines = [
    `Mode: conversion`,
    `Total Sessions: ${stats.total}`,
    `Completed: ${stats.complete_count}`,
    `Expired: ${stats.expired_count}`,
    `Open: ${stats.open_count}`,
    `Overall Conversion Rate: ${stats.conversion_rate_pct}%`,
  ];
  return `## Analysis Overview\n${lines.join("\n")}`;
}

function buildConversionMetricsSection(stats: ConversionStats): string {
  const headers = ["Segment", "Total Sessions", "Completed", "Expired", "Open", "Conversion Rate"];
  const rows: Record<string, string>[] = [
    {
      "Segment": "New",
      "Total Sessions": String(stats.new_total),
      "Completed": String(stats.new_complete),
      "Expired": String(stats.new_expired),
      "Open": String(stats.new_open),
      "Conversion Rate": `${stats.new_conversion_rate_pct}%`,
    },
    {
      "Segment": "Returning",
      "Total Sessions": String(stats.returning_total),
      "Completed": String(stats.returning_complete),
      "Expired": String(stats.returning_expired),
      "Open": String(stats.returning_open),
      "Conversion Rate": `${stats.returning_conversion_rate_pct}%`,
    },
  ];
  return `## Conversion Metrics by Segment\n${formatCSV(headers, rows)}`;
}

function buildHints(
  mode: string,
  sessionCount: number,
  spikeStats: SpikeStats | null,
  convStats: ConversionStats | null,
  degraded: string[],
  hasMore: boolean,
): string[] {
  const hints: string[] = [
    "CheckoutSession status values: open (payment in progress), complete (payment successful), expired (session timed out without payment completion)",
    "All monetary amounts (amount_total) are in the smallest currency unit (e.g., cents for USD). Divide by 100 for display in the output.",
    "Customer.created is a Unix timestamp in seconds. Customers whose created timestamp falls within the analysis window (time_from..time_to) are classified as 'new' for conversion segmentation; all others are 'returning'.",
  ];
  if (mode === "spike" && spikeStats !== null && spikeStats.expiry_rate_pct > 30) {
    hints.push(`Expiry rate of ${spikeStats.expiry_rate_pct}% significantly exceeds the typical 10–15% baseline — this is a statistically significant spike requiring immediate investigation`);
  }
  if (mode === "conversion" && convStats !== null && convStats.new_conversion_rate_pct < convStats.returning_conversion_rate_pct) {
    hints.push(`New customer conversion rate (${convStats.new_conversion_rate_pct}%) is below returning customer rate (${convStats.returning_conversion_rate_pct}%) — checkout flow may present friction for first-time visitors`);
  }
  if (mode === "spike" && spikeStats !== null && spikeStats.complaint_match_count !== null && spikeStats.complaint_match_count === 0) {
    hints.push("None of the provided complaint customer IDs matched expired sessions in this window — consider expanding the time range or verifying the customer IDs against Stripe Dashboard");
  }
  if (sessionCount === 0) {
    hints.push("No checkout sessions found in the specified time window — verify that time_from and time_to are correct Unix timestamps in seconds");
  }
  if (degraded.length > 0) {
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable`);
  }
  if (hasMore) {
    hints.push("Result set was truncated (has_more=true). Only the first page of sessions was analyzed. Narrow the time window to avoid missing sessions.");
  }
  return hints;
}

// ─── Handler ─────────────────────────────────────────────────────

export const checkoutSessionAnalyzerHandler = async (rawParams: Record<string, unknown>, ctx: ToolContext<StripeClient>): Promise<ToolResult> => {
  const p = rawParams as Record<string, unknown>;
  validateRequiredString(p, "mode");
  validateRequiredString(p, "time_from");
  validateRequiredString(p, "time_to");
  const params = rawParams as unknown as CheckoutSessionAnalyzerParams;
  if (params.mode !== "spike" && params.mode !== "conversion") {
    throw noDataError("CheckoutSession", "mode must be 'spike' or 'conversion'");
  }

  // Step 1: Fetch c1 (CRITICAL)
  const c1Response = await fetchCheckoutSessions(ctx, params);
  const primarySessions = c1Response.data ?? [];
  const hasMore = c1Response.has_more;

  // Step 2: Fetch c2 + c3 in parallel (ENRICHMENT)
  const [r2, r3] = await Promise.allSettled([
    fetchCustomers(ctx, params),
    params.mode === "spike"
      ? fetchCompletedSessions(ctx, params)
      : Promise.resolve<StripeListResponse<CheckoutSession>>({ data: [], has_more: false }),
  ]);

  const customerData = r2.status === "fulfilled" ? (r2.value.data ?? []) : [];
  const completedData = r3.status === "fulfilled" ? (r3.value.data ?? []) : [];
  const degraded: string[] = [];
  if (r2.status === "rejected") degraded.push("Customer");
  if (r3.status === "rejected" && params.mode === "spike") degraded.push("CompletedSessions");

  // t2–t3: Build customer map and enrich sessions
  const customerMap = buildCustomerMap(customerData);
  const enrichedSessions = enrichSessions(primarySessions, customerMap);
  const budget = getTokenBudget("concise", ctx.env);
  const maxResults = getMaxResults("concise");
  const sessionCount = enrichedSessions.length;
  const complaintIds = params.complaint_customer_ids ?? [];

  // t4/t5: Mode-specific compute + format
  let spikeStats: SpikeStats | null = null;
  let convStats: ConversionStats | null = null;
  let content = "";
  let totalItems = 0;
  let shownItems = 0;

  if (params.mode === "spike") {
    spikeStats = computeSpikeStats(enrichedSessions, completedData, complaintIds);
    const overviewSection = buildSpikeOverview(spikeStats);
    const { content: grp, total, shown } = buildCustomerGroupsSection(spikeStats.customer_groups, maxResults);
    const ctxLine = `Analyzing ${spikeStats.expired_count} expired sessions from ${params.time_from} to ${params.time_to} in spike mode`;
    content = [ctxLine, overviewSection, grp].join("\n\n");
    if (sessionCount === 0) content += "\n\nNo CheckoutSession records found in the specified time window.";
    totalItems = total;
    shownItems = shown;
  } else {
    convStats = computeConversionStats(enrichedSessions);
    const overviewSection = buildConversionOverview(convStats);
    const metricsSection = buildConversionMetricsSection(convStats);
    const ctxLine = `Analyzing ${convStats.total} sessions from ${params.time_from} to ${params.time_to} in conversion mode`;
    content = [ctxLine, overviewSection, metricsSection].join("\n\n");
    if (sessionCount === 0) content += "\n\nNo CheckoutSession records found in the specified time window.";
    totalItems = 2;
    shownItems = 2;
  }

  const { content: trimmed, pagination } = enforceTokenBudget(
    content, budget, totalItems, shownItems, 0,
  );

  const hints = buildHints(params.mode, sessionCount, spikeStats, convStats, degraded, hasMore);

  return { content: trimmed, hints, pagination };
};

void CheckoutSessionAnalyzerInput;
