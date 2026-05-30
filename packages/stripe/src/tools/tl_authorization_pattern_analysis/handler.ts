import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { StripeClient } from "../../adapter/client.js";
import { AuthorizationPatternAnalysisInput } from "./schema.js";
import type {
  AuthorizationPatternAnalysisParams,
  IssuingAuthorization,
  IssuingCard,
  EnrichedAuthorization,
  SpendGroup,
  DeclineGroup,
  SummaryMetrics,
  TopCardDetail,
  StripeListResponse,
} from "./types.js";
import { formatCSV } from "../../adapter/stripe-output.js";
import { enforceTokenBudget, getTokenBudget, getMaxResults, livemodeMixWarning } from "../../adapter/stripe-output.js";
import { noDataError, validateRequiredString, isFeatureNotActivatedError, featureNotActivatedResult } from "../../adapter/stripe-errors.js";

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchAuthorizations(
  ctx: ToolContext<StripeClient>,
  params: AuthorizationPatternAnalysisParams,
): Promise<StripeListResponse<IssuingAuthorization>> {
  const qp: Record<string, string> = {
    "created[gte]": String(params.created_gte),
    "limit": String(params.limit ?? 100),
  };
  if (params.created_lte != null) qp["created[lte]"] = String(params.created_lte);
  if (params.card_id != null) qp["card"] = params.card_id;
  if (params.cardholder_id != null) qp["cardholder"] = params.cardholder_id;
  if (params.status != null) qp["status"] = params.status;
  if (params.starting_after != null) qp["starting_after"] = params.starting_after;
  if (params.ending_before != null) qp["ending_before"] = params.ending_before;
  return ctx.provider.get<StripeListResponse<IssuingAuthorization>>("/v1/issuing/authorizations", qp);
}

async function fetchCards(
  ctx: ToolContext<StripeClient>,
  params: AuthorizationPatternAnalysisParams,
): Promise<StripeListResponse<IssuingCard>> {
  const qp: Record<string, string> = { limit: "100" };
  if (params.cardholder_id != null) qp["cardholder"] = params.cardholder_id;
  return ctx.provider.get<StripeListResponse<IssuingCard>>("/v1/issuing/cards", qp);
}

async function fetchTopCard(ctx: ToolContext<StripeClient>, cardId: string): Promise<IssuingCard> {
  return ctx.provider.get<IssuingCard>(`/v1/issuing/cards/${cardId}`, {});
}

// ─── Compute / Derive helpers ────────────────────────────────────

function coerceId(val: string | { id: string }): string {
  return typeof val === "object" && val !== null ? val.id : val;
}

function coerceAuthorization(a: IssuingAuthorization): EnrichedAuthorization {
  return {
    id: a.id,
    amount: a.amount,
    approved: a.approved,
    currency: a.currency,
    card: coerceId(a.card as unknown as string | { id: string }),
    cardholder: coerceId(a.cardholder as unknown as string | { id: string }),
    created: a.created,
    status: a.status,
    merchant_data: a.merchant_data,
    request_history: a.request_history ?? [],
    card_meta: null,
  };
}

function computeSpendGroups(auths: EnrichedAuthorization[]): SpendGroup[] {
  const map = new Map<string, SpendGroup>();
  for (const a of auths) {
    const cat = a.merchant_data.category;
    const g = map.get(cat);
    if (g) {
      g.total_amount += a.amount;
      g.transaction_count += 1;
      if (!g.distinct_cards.includes(a.card)) g.distinct_cards.push(a.card);
    } else {
      map.set(cat, {
        category: cat,
        category_code: a.merchant_data.category_code,
        total_amount: a.amount,
        transaction_count: 1,
        distinct_cards: [a.card],
      });
    }
  }
  return [...map.values()].sort((a, b) => b.total_amount - a.total_amount).slice(0, 20);
}

function computeDeclineGroups(auths: EnrichedAuthorization[]): DeclineGroup[] {
  const declined = auths.filter((a) => !a.approved);
  const map = new Map<string, DeclineGroup>();
  for (const a of declined) {
    const lastDecline = [...a.request_history].reverse().find((r) => !r.approved);
    const reason = lastDecline?.reason ?? "unknown";
    const g = map.get(reason);
    if (g) {
      g.total_amount += a.amount;
      g.decline_count += 1;
      if (!g.affected_cards.includes(a.card)) g.affected_cards.push(a.card);
    } else {
      map.set(reason, { reason_code: reason, total_amount: a.amount, decline_count: 1, affected_cards: [a.card] });
    }
  }
  return [...map.values()]
    .sort((a, b) => b.decline_count - a.decline_count || b.total_amount - a.total_amount)
    .slice(0, 20);
}

function computeMetrics(
  auths: EnrichedAuthorization[],
  spendGroups: SpendGroup[],
  declineGroups: DeclineGroup[],
  mode: string,
): SummaryMetrics {
  const total = auths.length;
  const totalAmt = auths.reduce((s, a) => s + a.amount, 0);
  const totalDeclined = auths.filter((a) => !a.approved).length;
  const rate = total > 0 ? ((totalDeclined / total) * 100).toFixed(2) : "0.00";
  return {
    total_authorizations: total,
    total_amount_cents: totalAmt,
    total_declined: totalDeclined,
    overall_decline_rate_pct: rate,
    top_mcc: mode === "spend_spike" ? (spendGroups[0]?.category ?? "N/A") : undefined,
    top_decline_reason: mode === "decline_rate" ? (declineGroups[0]?.reason_code ?? "N/A") : undefined,
  };
}

function deriveTopCardId(groups: SpendGroup[], auths: EnrichedAuthorization[]): string | null {
  if (groups.length === 0) return null;
  const topCat = groups[0]!.category;
  const inGroup = auths.filter((a) => a.merchant_data.category === topCat);
  if (inGroup.length === 0) return null;
  return inGroup.reduce((max, a) => (a.amount > max.amount ? a : max), inGroup[0]!).card;
}

// ─── Output builders ─────────────────────────────────────────────

function buildContextLine(params: AuthorizationPatternAnalysisParams, total: number, rate: string): string {
  const gteIso = new Date(params.created_gte * 1000).toISOString();
  const lteIso = params.created_lte != null ? new Date(params.created_lte * 1000).toISOString() : new Date().toISOString();
  return `Showing ${total} authorizations from ${gteIso} to ${lteIso} | Mode: ${params.analysis_mode} | Decline rate: ${rate}%`;
}

function buildSummaryKV(metrics: SummaryMetrics, mode: string): string {
  const lines = [
    `## Summary Metrics`,
    `Total Authorizations: ${metrics.total_authorizations}`,
    `Total Amount (cents): ${metrics.total_amount_cents}`,
    `Total Declined: ${metrics.total_declined}`,
    `Overall Decline Rate: ${metrics.overall_decline_rate_pct}%`,
  ];
  if (mode === "spend_spike" && metrics.top_mcc != null) lines.push(`Top MCC: ${metrics.top_mcc}`);
  if (mode === "decline_rate" && metrics.top_decline_reason != null) lines.push(`Top Decline Reason: ${metrics.top_decline_reason}`);
  return lines.join("\n");
}

function buildSpendTable(groups: SpendGroup[]): string {
  if (groups.length === 0) return "## MCC Spend Breakdown\nNo authorizations to group.";
  const headers = ["MCC Category", "Category Code", "Total Amount (cents)", "Transaction Count", "Distinct Cards"];
  const rows: Record<string, string>[] = groups.map((g) => ({
    "MCC Category": g.category,
    "Category Code": g.category_code,
    "Total Amount (cents)": String(g.total_amount),
    "Transaction Count": String(g.transaction_count),
    "Distinct Cards": g.distinct_cards.join(", "),
  }));
  return `## MCC Spend Breakdown\n${formatCSV(headers, rows)}`;
}

function buildDeclineTable(groups: DeclineGroup[], totalDeclined: number): string {
  if (groups.length === 0) return "## Decline Reason Ranking\nNo declined authorizations.";
  const headers = ["Decline Reason", "Decline Count", "Total Amount (cents)", "Affected Cards", "% of All Declines"];
  const rows: Record<string, string>[] = groups.map((g) => ({
    "Decline Reason": g.reason_code,
    "Decline Count": String(g.decline_count),
    "Total Amount (cents)": String(g.total_amount),
    "Affected Cards": g.affected_cards.join(", "),
    "% of All Declines": totalDeclined > 0 ? ((g.decline_count / totalDeclined) * 100).toFixed(2) + "%" : "0.00%",
  }));
  return `## Decline Reason Ranking\n${formatCSV(headers, rows)}`;
}

function buildTopCardKV(detail: TopCardDetail): string {
  const lines = [
    `## Top Card Detail`,
    `Card ID: ${detail.id}`,
    `Last 4: ${detail.last4}`,
    `Type: ${detail.type}`,
    `Cardholder: ${detail.cardholder_name}`,
    `Allowed Categories: ${detail.allowed_categories.join(", ") || "none"}`,
    `Blocked Categories: ${detail.blocked_categories.join(", ") || "none"}`,
  ];
  if (detail.spending_limits.length > 0) {
    lines.push(`Spending Limits: ${detail.spending_limits.map((l) => `${l.interval}:${l.amount}`).join(", ")}`);
  }
  return lines.join("\n");
}

function buildHints(
  metrics: SummaryMetrics,
  mode: string,
  spendGroups: SpendGroup[],
  declineGroups: DeclineGroup[],
  hasMore: boolean,
  degraded: string[],
  lastAuthId?: string,
): string[] {
  const hints: string[] = [
    "Authorization amounts are in the smallest currency unit (e.g., cents for USD). Divide by 100 for display in major currency units.",
    "MCC (Merchant Category Code) is found in merchant_data.category; category_code is the raw 4-digit ISO 18245 code.",
    "A decline reason of 'spending_controls' means the authorization was blocked by the card's own spending limits configured in the card program, not by the issuing bank.",
    "request_history contains all approval/decline attempts for a single authorization; the last entry with approved=false provides the final decline reason code.",
    "Pagination: if the analysis window yields has_more=true on the authorization list, results cover only the fetched page (up to limit). Narrow the time window or increase limit to capture complete data.",
  ];
  const ratePct = parseFloat(metrics.overall_decline_rate_pct);
  if (ratePct > 10) {
    hints.push(`Decline rate of ${metrics.overall_decline_rate_pct}% exceeds the 10% caution threshold — review card spending_controls and card program authorization rules.`);
  }
  if (mode === "spend_spike" && spendGroups.length > 0 && (spendGroups[0]?.total_amount ?? 0) > 100000) {
    hints.push(`Top MCC '${metrics.top_mcc ?? "N/A"}' accounts for over $1,000 in spend. Verify this aligns with expected cardholder activity and spending control limits.`);
  }
  if (hasMore) {
    const cursorHint = lastAuthId ? ` Pass starting_after=${lastAuthId} to fetch the next page.` : " Narrow the time window or use starting_after for complete data.";
    hints.push(`Results are paginated — not all authorizations in the window are shown.${cursorHint}`);
  }
  if (mode === "decline_rate" && declineGroups.length > 0 && declineGroups[0]?.reason_code === "card_velocity_exceeded") {
    hints.push("Top decline reason is 'card_velocity_exceeded'. Review spending_controls.spending_limits on affected cards — the velocity interval may be misconfigured.");
  }
  if (degraded.length > 0) {
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable`);
  }
  return hints;
}

// ─── Handler ─────────────────────────────────────────────────────

export const authorizationPatternAnalysisHandler = async (rawParams: Record<string, unknown>, ctx: ToolContext<StripeClient>): Promise<ToolResult> => {
  const p = rawParams as Record<string, unknown>;
  validateRequiredString(p, "analysis_mode");
  const params = rawParams as unknown as AuthorizationPatternAnalysisParams;

  if (params.analysis_mode !== "spend_spike" && params.analysis_mode !== "decline_rate") {
    throw noDataError("analysis_mode", "must be 'spend_spike' or 'decline_rate'");
  }

  // Step 1: Fetch c1 + c2 in parallel
  const [r1, r2] = await Promise.allSettled([
    fetchAuthorizations(ctx, params),
    fetchCards(ctx, params),
  ]);

  if (r1.status === "rejected") {
    const activationMsg = isFeatureNotActivatedError(r1.reason);
    if (activationMsg) return featureNotActivatedResult("Authorization Pattern Analysis", activationMsg);
    throw r1.reason as Error;
  }

  if (!r1.value?.data) {
    throw noDataError("IssuingAuthorization", "authorization pattern analysis — Stripe returned no data array");
  }
  const { data: rawAuths, has_more: hasMore } = r1.value;
  const lastAuthId = rawAuths[rawAuths.length - 1]?.id ?? "";
  const degraded: string[] = [];
  const cards = r2.status === "fulfilled" ? r2.value.data : [];
  if (r2.status === "rejected") degraded.push("IssuingCard");

  // t1: Extract and coerce IDs
  const coerced = rawAuths.map(coerceAuthorization);

  // Handle empty authorizations (graceful: return 0-summary instead of throw)
  if (coerced.length === 0) {
    const contextLine = buildContextLine(params, 0, "0.00");
    const content = `${contextLine}\n\nNo IssuingAuthorization records found in the specified time window.`;
    const budget = getTokenBudget("concise", ctx.env);
    const { content: trimmed, pagination } = enforceTokenBudget(content, budget, 0, 0, 0);
    return {
      content: trimmed,
      hints: ["Authorization amounts are in the smallest currency unit (e.g., cents for USD). Divide by 100 for display in major currency units."],
      pagination,
    };
  }

  // t2: Enrich with card data
  const cardMap = new Map<string, IssuingCard>(cards.map((c) => [c.id, c]));
  const enriched: EnrichedAuthorization[] = coerced.map((a) => ({ ...a, card_meta: cardMap.get(a.card) ?? null }));

  // t3/t4/t5: Group and sort (adaptive)
  const spendGroups = params.analysis_mode === "spend_spike" ? computeSpendGroups(enriched) : [];
  const declineGroups = params.analysis_mode === "decline_rate" ? computeDeclineGroups(enriched) : [];
  const sortedGroups = params.analysis_mode === "spend_spike" ? spendGroups : declineGroups;

  // t6: Compute summary metrics
  const metrics = computeMetrics(enriched, spendGroups, declineGroups, params.analysis_mode);

  // t7: Fetch c3 (spend_spike only, optional)
  let topCardDetail: TopCardDetail | null = null;
  if (params.analysis_mode === "spend_spike") {
    const topCardId = deriveTopCardId(spendGroups, enriched);
    if (topCardId) {
      try {
        const card = await fetchTopCard(ctx, topCardId);
        topCardDetail = {
          id: card.id,
          last4: card.last4,
          type: card.type,
          cardholder_name: card.cardholder.name,
          spending_limits: card.spending_controls.spending_limits,
          allowed_categories: card.spending_controls.allowed_categories,
          blocked_categories: card.spending_controls.blocked_categories ?? [],
        };
      } catch {
        topCardDetail = null;
      }
    }
  }

  // Format output
  const budget = getTokenBudget("concise", ctx.env);
  const maxResults = getMaxResults("concise");
  const contextLine = buildContextLine(params, enriched.length, metrics.overall_decline_rate_pct);
  const summaryKV = buildSummaryKV(metrics, params.analysis_mode);
  const tableSection = params.analysis_mode === "spend_spike"
    ? buildSpendTable(spendGroups.slice(0, maxResults))
    : buildDeclineTable(declineGroups.slice(0, maxResults), metrics.total_declined);
  const topCardSection = topCardDetail != null ? `\n\n${buildTopCardKV(topCardDetail)}` : "";
  const content = `${contextLine}\n\n${summaryKV}\n\n${tableSection}${topCardSection}`;

  const { content: trimmed, pagination } = enforceTokenBudget(
    content, budget, enriched.length, sortedGroups.length, 0,
  );

  const baseHints = buildHints(metrics, params.analysis_mode, spendGroups, declineGroups, hasMore, degraded, lastAuthId);
  const livemodeWarn = livemodeMixWarning(rawAuths as unknown[]);
  const hints = livemodeWarn ? [...baseHints, livemodeWarn] : baseHints;

  return {
    content: trimmed,
    hints,
    pagination,
  };
};

void AuthorizationPatternAnalysisInput;
