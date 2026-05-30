import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { StripeClient } from "../../adapter/client.js";
import { CardCancellationVerifierInput } from "./schema.js";
import type {
  CardCancellationVerifierParams,
  IssuingCardItem,
  IssuingCardDetail,
  IssuingAuthItem,
  IssuingCardListResponse,
  IssuingAuthListResponse,
  SummaryMetrics,
} from "./types.js";
import { formatCSV, enforceTokenBudget, getTokenBudget } from "../../adapter/stripe-output.js";
import { noDataError, validateRequiredString, isFeatureNotActivatedError, featureNotActivatedResult } from "../../adapter/stripe-errors.js";

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchCardholderCards(
  ctx: ToolContext<StripeClient>,
  params: CardCancellationVerifierParams,
): Promise<IssuingCardListResponse> {
  return ctx.provider.get<IssuingCardListResponse>("/v1/issuing/cards", {
    cardholder: params.cardholder_id,
    limit: "100",
  });
}

async function fetchCardDetail(
  ctx: ToolContext<StripeClient>,
  params: CardCancellationVerifierParams,
): Promise<IssuingCardDetail> {
  return ctx.provider.get<IssuingCardDetail>(`/v1/issuing/cards/${params.card_id}`);
}

async function fetchPendingAuths(
  ctx: ToolContext<StripeClient>,
  params: CardCancellationVerifierParams,
): Promise<IssuingAuthListResponse> {
  return ctx.provider.get<IssuingAuthListResponse>("/v1/issuing/authorizations", {
    card: params.card_id,
    status: "pending",
    limit: "100",
  });
}

async function fetchRecentAuths(
  ctx: ToolContext<StripeClient>,
  params: CardCancellationVerifierParams,
): Promise<IssuingAuthListResponse> {
  return ctx.provider.get<IssuingAuthListResponse>("/v1/issuing/authorizations", {
    card: params.card_id,
    limit: String(params.recent_auth_limit ?? 10),
  });
}

// ─── Compute / Derive helpers ────────────────────────────────────

function computeSummaryMetrics(
  cardDetail: IssuingCardDetail,
  pendingAuths: IssuingAuthItem[],
  cardholderCards: IssuingCardItem[],
): SummaryMetrics {
  const pending_count = pendingAuths.length;
  const pending_total_cents = pendingAuths.reduce((sum, a) => sum + a.amount, 0);
  const cardholder_total_cards = cardholderCards.length;
  const card_status_confirmed_canceled = cardDetail.status === "canceled";
  const has_pending_risk = pending_count > 0;
  let compliance_status: "CLEARED" | "PENDING_RISK" | "NOT_CANCELED";
  if (card_status_confirmed_canceled && pending_count === 0) {
    compliance_status = "CLEARED";
  } else if (card_status_confirmed_canceled && pending_count > 0) {
    compliance_status = "PENDING_RISK";
  } else {
    compliance_status = "NOT_CANCELED";
  }
  return {
    pending_count,
    pending_total_cents,
    cardholder_total_cards,
    card_status_confirmed_canceled,
    has_pending_risk,
    compliance_status,
  };
}

// ─── Format helpers ───────────────────────────────────────────────

function buildCardStatusSection(card: IssuingCardDetail): string {
  return [
    "## Card Status",
    `Card ID: ${card.id}`,
    `Last4: ${card.last4}`,
    `Status: ${card.status}`,
    `Type: ${card.type}`,
    `Brand: ${card.brand}`,
    `Currency: ${card.currency}`,
    `Cardholder: ${card.cardholder}`,
    `Expiry: ${card.exp_month}/${card.exp_year}`,
    `Cancellation Reason: ${card.cancellation_reason ?? "not recorded"}`,
  ].join("\n");
}

function buildComplianceSummarySection(summary: SummaryMetrics): string {
  return [
    "## Compliance Summary",
    `Compliance Status: ${summary.compliance_status}`,
    `Pending Count: ${summary.pending_count}`,
    `Pending Total (cents): ${summary.pending_total_cents}`,
    `Cardholder Total Cards: ${summary.cardholder_total_cards}`,
    `Card Confirmed Canceled: ${summary.card_status_confirmed_canceled}`,
  ].join("\n");
}

function buildPendingAuthsTable(pendingAuths: IssuingAuthItem[]): string {
  const headers = ["Auth ID", "Amount", "Currency", "Merchant", "Category", "City", "Country", "Created"];
  if (pendingAuths.length === 0) return "## Pending Authorizations\n(none)";
  const rows: Record<string, string>[] = pendingAuths.map((a) => ({
    "Auth ID": a.id,
    "Amount": String(a.amount),
    "Currency": a.currency,
    "Merchant": a.merchant_data.name,
    "Category": a.merchant_data.category,
    "City": a.merchant_data.city,
    "Country": a.merchant_data.country,
    "Created": new Date(a.created * 1000).toISOString(),
  }));
  return `## Pending Authorizations\n${formatCSV(headers, rows)}`;
}

function buildRecentAuthsTable(recentAuths: IssuingAuthItem[]): string {
  const headers = ["Created", "Amount", "Currency", "Merchant", "Category", "Status", "Approved"];
  if (recentAuths.length === 0) return "## Recent Authorization History\n(none)";
  const rows: Record<string, string>[] = recentAuths.map((a) => ({
    "Created": new Date(a.created * 1000).toISOString(),
    "Amount": String(a.amount),
    "Currency": a.currency,
    "Merchant": a.merchant_data.name,
    "Category": a.merchant_data.category,
    "Status": a.status,
    "Approved": String(a.approved),
  }));
  return `## Recent Authorization History\n${formatCSV(headers, rows)}`;
}

function buildAllCardsTable(cardholderCards: IssuingCardItem[]): string {
  const headers = ["Card ID", "Last4", "Status", "Type", "Cancellation Reason", "Created"];
  const rows: Record<string, string>[] = cardholderCards.map((c) => ({
    "Card ID": c.id,
    "Last4": c.last4,
    "Status": c.status,
    "Type": c.type,
    "Cancellation Reason": c.cancellation_reason ?? "not recorded",
    "Created": new Date(c.created * 1000).toISOString(),
  }));
  return `## All Cardholder Cards\n${formatCSV(headers, rows)}`;
}

function buildHints(summary: SummaryMetrics, cardStatus: string, degraded: string[]): string[] {
  const hints: string[] = [
    "Authorization status values: pending (not yet captured — merchant can still collect funds), closed (settled and complete), reversed (voided by issuer or merchant).",
    "Card status values: active (usable for purchases), inactive (temporarily blocked), canceled (permanently terminated — no new authorizations approved).",
    "Amounts are in the smallest currency unit (cents for USD). Divide by 100 for human-readable dollar amounts.",
    "A canceled card may still have pending authorizations that merchants can capture against the network — contact the card network immediately if unauthorized spend risk is detected after employee termination.",
  ];
  if (summary.pending_count > 0) {
    hints.push(
      `${summary.pending_count} pending authorization(s) totaling ${summary.pending_total_cents} cents remain on this canceled card. Manual clearance or card network block required before compliance sign-off.`,
    );
  }
  if (cardStatus !== "canceled") {
    hints.push(
      `Card status is '${cardStatus}' — cancellation has not been confirmed. Verify card suspension is applied before using this report for compliance sign-off.`,
    );
  }
  if (summary.cardholder_total_cards > 1) {
    hints.push(
      `${summary.cardholder_total_cards} cards found for this cardholder — audit all cards for the terminated employee, not only the specified card.`,
    );
  }
  if (summary.compliance_status === "CLEARED") {
    hints.push(
      "Card is in canceled status with zero pending authorizations — cleared for compliance sign-off.",
    );
  }
  if (degraded.length > 0) {
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable`);
  }
  return hints;
}

// ─── Handler ─────────────────────────────────────────────────────

export const cardCancellationVerifierHandler = async (rawParams: Record<string, unknown>, ctx: ToolContext<StripeClient>): Promise<ToolResult> => {
  const p = rawParams as Record<string, unknown>;
  validateRequiredString(p, "cardholder_id");
  validateRequiredString(p, "card_id");
  const params = rawParams as unknown as CardCancellationVerifierParams;

  // Step 1: Fetch c1 (CRITICAL — list cardholder cards)
  let cardsListResp: IssuingCardListResponse;
  try {
    cardsListResp = await fetchCardholderCards(ctx, params);
  } catch (err) {
    const activationMsg = isFeatureNotActivatedError(err);
    if (activationMsg) return featureNotActivatedResult("Card Cancellation Verifier", activationMsg);
    throw err;
  }
  const cardholderCards = [...cardsListResp.data].sort((a, b) => b.created - a.created);
  if (cardholderCards.length === 0) {
    throw noDataError("IssuingCard", `cardholder ${params.cardholder_id}`);
  }

  // Step 2: Fetch c2 (CRITICAL — get card detail)
  const rawCardDetail = await fetchCardDetail(ctx, params);
  const cardDetail: IssuingCardDetail = {
    ...rawCardDetail,
    cancellation_reason: rawCardDetail.cancellation_reason ?? "not recorded",
  };

  // Step 3: Fetch c3 + c4 in parallel (c3 CRITICAL, c4 ENRICHMENT)
  const [pendingResult, recentResult] = await Promise.allSettled([
    fetchPendingAuths(ctx, params),
    fetchRecentAuths(ctx, params),
  ]);

  if (pendingResult.status === "rejected") throw pendingResult.reason as Error;
  const pendingAuths = [...pendingResult.value.data].sort((a, b) => b.created - a.created);

  const degraded: string[] = [];
  const recentAuths =
    recentResult.status === "fulfilled"
      ? [...recentResult.value.data]
          .sort((a, b) => b.created - a.created)
          .slice(0, params.recent_auth_limit ?? 10)
      : [];
  if (recentResult.status === "rejected") degraded.push("Recent Authorization History");

  // Step 4: Compute summary metrics (t5)
  const summary = computeSummaryMetrics(cardDetail, pendingAuths, cardholderCards);

  // Step 5: Format output
  const budget = getTokenBudget("detailed", ctx.env);
  const contextLine = `Card ${cardDetail.id} (last4: ${cardDetail.last4}) — Status: ${cardDetail.status} — Compliance: ${summary.compliance_status} — ${summary.pending_count} pending authorization(s) — ${summary.cardholder_total_cards} card(s) on cardholder`;
  const totalItems = cardholderCards.length + pendingAuths.length + recentAuths.length;
  const content = [
    contextLine,
    "",
    buildCardStatusSection(cardDetail),
    "",
    buildComplianceSummarySection(summary),
    "",
    buildPendingAuthsTable(pendingAuths),
    "",
    buildRecentAuthsTable(recentAuths),
    "",
    buildAllCardsTable(cardholderCards),
  ].join("\n");

  const { content: trimmed, pagination } = enforceTokenBudget(
    content,
    budget,
    totalItems,
    totalItems,
    0,
  );

  // Step 6: Hints
  const hints = buildHints(summary, cardDetail.status, degraded);

  return { content: trimmed, hints, pagination };
};

void CardCancellationVerifierInput;
