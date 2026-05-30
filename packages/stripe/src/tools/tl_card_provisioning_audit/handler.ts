import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { StripeClient } from "../../adapter/client.js";
import { CardProvisioningAuditInput } from "./schema.js";
import type {
  CardProvisioningAuditParams,
  AccountResponse,
  IssuingCard,
  IssuingCardDetail,
  CardListResponse,
  AccountCapacity,
  DuplicateCheckResult,
  EnrichedFailure,
  AuditSummary,
} from "./types.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/stripe-output.js";
import { validateRequiredString, isFeatureNotActivatedError, featureNotActivatedResult } from "../../adapter/stripe-errors.js";

// ─── Fetch helpers ────────────────────────────────────────────────

async function fetchAccount(
  ctx: ToolContext<StripeClient>,
  accountId: string,
): Promise<AccountResponse> {
  return ctx.provider.get<AccountResponse>(`/v1/accounts/${accountId}`, {});
}

async function fetchCardsForCardholder(
  ctx: ToolContext<StripeClient>,
  cardholderId: string,
  limit: number,
): Promise<CardListResponse> {
  return ctx.provider.get<CardListResponse>("/v1/issuing/cards", {
    cardholder: cardholderId,
    limit: String(limit),
  });
}

async function fetchCardsSinceTimestamp(
  ctx: ToolContext<StripeClient>,
  provisioningAfter: number,
  limit: number,
): Promise<CardListResponse> {
  return ctx.provider.get<CardListResponse>("/v1/issuing/cards", {
    "created[gte]": String(provisioningAfter),
    limit: String(limit),
  });
}

async function fetchCardDetail(
  ctx: ToolContext<StripeClient>,
  cardId: string,
): Promise<IssuingCardDetail> {
  return ctx.provider.get<IssuingCardDetail>(`/v1/issuing/cards/${cardId}`, {});
}

// ─── Compute helpers ──────────────────────────────────────────────

function computeDuplicateCheck(
  cardholderIds: string[],
  c2Results: PromiseSettledResult<CardListResponse>[],
): DuplicateCheckResult[] {
  return cardholderIds.map((cardholderId, i) => {
    const result = c2Results[i];
    const cards = result?.status === "fulfilled" ? result.value.data : [];
    const matching = cards.filter(c => c.cardholder === cardholderId);
    return {
      cardholderId,
      existingCardCount: matching.length,
      existingCardIds: matching.map(c => c.id),
      isDuplicate: matching.length > 0,
    };
  });
}

function enrichFailures(
  failed: IssuingCard[],
  c4Results: PromiseSettledResult<IssuingCardDetail>[],
  expectedStatus: string,
): EnrichedFailure[] {
  return failed.map((card, i) => {
    const result = c4Results[i];
    if (result?.status === "fulfilled") {
      const detail = result.value;
      return {
        id: card.id,
        last4: card.last4,
        cardholderId: card.cardholder,
        actualStatus: card.status,
        expectedStatus,
        shippingStatus: detail.shipping?.status ?? null,
        trackingNumber: detail.shipping?.tracking_number ?? null,
        cancellationReason: detail.cancellation_reason ?? null,
      };
    }
    return {
      id: card.id,
      last4: card.last4,
      cardholderId: card.cardholder,
      actualStatus: card.status,
      expectedStatus,
      shippingStatus: null,
      trackingNumber: null,
      cancellationReason: "unavailable",
    };
  });
}

// ─── Format helpers ───────────────────────────────────────────────

function buildCapacitySection(capacity: AccountCapacity): string {
  return [
    "## Account Issuing Capacity",
    `Account ID: ${capacity.accountId}`,
    `Card Issuing Status: ${capacity.cardIssuingStatus}`,
    `Capable: ${String(capacity.isCapable)}`,
  ].join("\n");
}

function buildDuplicateTable(results: DuplicateCheckResult[], maxResults: number): string {
  const headers = ["Cardholder ID", "Existing Card Count", "Existing Card IDs", "Duplicate Flag"];
  const rows: Record<string, string>[] = results.slice(0, maxResults).map(r => ({
    "Cardholder ID": r.cardholderId,
    "Existing Card Count": String(r.existingCardCount),
    "Existing Card IDs": r.existingCardIds.join(", ") || "none",
    "Duplicate Flag": r.isDuplicate ? "YES" : "NO",
  }));
  return `## Duplicate Cardholder Detection\n${formatCSV(headers, rows)}`;
}

function buildConfirmedTable(confirmed: IssuingCard[], maxResults: number): string {
  const headers = ["Card ID", "Last4", "Cardholder ID", "Status", "Shipping Status"];
  const rows: Record<string, string>[] = confirmed.slice(0, maxResults).map(c => ({
    "Card ID": c.id,
    "Last4": c.last4,
    "Cardholder ID": c.cardholder,
    "Status": c.status,
    "Shipping Status": c.shipping?.status ?? "N/A",
  }));
  return `## Confirmed Provisioning\n${formatCSV(headers, rows)}`;
}

function buildFailuresTable(failures: EnrichedFailure[], maxResults: number): string {
  const headers = [
    "Card ID", "Last4", "Cardholder ID", "Expected Status",
    "Actual Status", "Shipping Status", "Tracking Number", "Cancellation Reason",
  ];
  const rows: Record<string, string>[] = failures.slice(0, maxResults).map(f => ({
    "Card ID": f.id,
    "Last4": f.last4,
    "Cardholder ID": f.cardholderId,
    "Expected Status": f.expectedStatus,
    "Actual Status": f.actualStatus,
    "Shipping Status": f.shippingStatus ?? "N/A",
    "Tracking Number": f.trackingNumber ?? "N/A",
    "Cancellation Reason": f.cancellationReason ?? "N/A",
  }));
  return `## Provisioning Failures\n${formatCSV(headers, rows)}`;
}

function buildHints(summary: AuditSummary, capacity: AccountCapacity, expectedStatus: string): string[] {
  const hints: string[] = [
    "IssuingCard status values after provisioning: 'inactive' = card created and ready for cardholder activation; 'active' = card already activated; 'canceled' = card terminated.",
    "Shipping status values: 'pending' = not yet shipped; 'shipped' = in transit to cardholder; 'delivered' = received by cardholder; 'failure' = delivery failed.",
    "Issuing capability on a connected account must be 'active' for card creation to succeed; 'pending' means under Stripe review; 'inactive' means blocked.",
    "IssuingCard LIST does not support filtering by an array of cardholder IDs — duplicate detection is performed client-side after downloading the full card list per cardholder.",
  ];
  if (summary.failureCount > 0) {
    hints.push(
      `${summary.failureCount} card(s) did not reach the expected '${expectedStatus}' status — review failure details and resubmit before the end-of-business deadline.`,
    );
  }
  if (summary.duplicateCount > 0) {
    hints.push(
      `${summary.duplicateCount} cardholder(s) already have existing cards — verify whether these are intentional replacements or provisioning errors before proceeding.`,
    );
  }
  if (capacity.cardIssuingStatus !== "active") {
    hints.push(
      `Account issuing capability is '${capacity.cardIssuingStatus}' — all card provisioning will fail until this capability is activated on the connected account.`,
    );
  }
  if (summary.confirmedCount === 0 && summary.failureCount === 0) {
    hints.push(
      "No cards found for the provided cardholder IDs within the provisioning window — verify that provisioning_after timestamp and cardholder IDs are correct.",
    );
  }
  return hints;
}

// ─── Handler ──────────────────────────────────────────────────────

export const cardProvisioningAuditHandler = async (rawParams: Record<string, unknown>, ctx: ToolContext<StripeClient>): Promise<ToolResult> => {
  const p = rawParams as Record<string, unknown>;
  validateRequiredString(p, "account_id");
  const params = rawParams as unknown as CardProvisioningAuditParams;

  // Step 1: c1 — fetch account (CRITICAL, throws on error)
  let accountResponse: AccountResponse;
  try {
    accountResponse = await fetchAccount(ctx, params.account_id);
  } catch (err) {
    const activationMsg = isFeatureNotActivatedError(err);
    if (activationMsg) return featureNotActivatedResult("Card Provisioning Audit", activationMsg);
    throw err;
  }
  const cardIssuingStatus = accountResponse.capabilities?.card_issuing ?? "inactive";
  const accountCapacity: AccountCapacity = {
    accountId: accountResponse.id,
    cardIssuingStatus,
    isCapable: cardIssuingStatus === "active",
  };

  // Step 2: c2 — iterate per cardholder_id (Promise.allSettled)
  const limit = params.card_limit;
  const expectedStatus = params.expected_status;
  const c2Results = await Promise.allSettled(
    params.cardholder_ids.map(chId => fetchCardsForCardholder(ctx, chId, limit)),
  );
  const duplicateCheckResults = computeDuplicateCheck(params.cardholder_ids, c2Results);

  // Step 3: c3 — fetch all cards in provisioning window (CRITICAL)
  let c3Response: CardListResponse;
  try {
    c3Response = await fetchCardsSinceTimestamp(ctx, params.provisioning_after, limit);
  } catch (err) {
    const activationMsg = isFeatureNotActivatedError(err);
    if (activationMsg) return featureNotActivatedResult("Card Provisioning Audit", activationMsg);
    throw err;
  }
  const cardholderSet = new Set(params.cardholder_ids);
  const filteredCards = c3Response.data.filter(c => cardholderSet.has(c.cardholder));
  const confirmed = filteredCards.filter(c => c.status === expectedStatus);
  const failed = filteredCards.filter(c => c.status !== expectedStatus);

  // Step 4: c4 — iterate per failed card (ENRICHMENT, graceful on failure)
  const c4Results = await Promise.allSettled(
    failed.map(card => fetchCardDetail(ctx, card.id)),
  );
  const enrichedFailures = enrichFailures(failed, c4Results, expectedStatus);

  // Step 5: Build summary
  const summary: AuditSummary = {
    totalCardholdersAudited: params.cardholder_ids.length,
    confirmedCount: confirmed.length,
    failureCount: failed.length,
    duplicateCount: duplicateCheckResults.filter(r => r.isDuplicate).length,
    cardIssuingStatus,
  };

  // Step 6: Format output
  const budget = getTokenBudget("concise", ctx.env);
  const maxResults = getMaxResults("concise");
  const total = filteredCards.length;
  const contextLine = `Card provisioning audit for account ${params.account_id}: ${summary.confirmedCount} cards confirmed, ${summary.failureCount} failures, ${summary.duplicateCount} duplicate cardholders detected across ${summary.totalCardholdersAudited} cardholder IDs`;
  const content = [
    contextLine, "",
    buildCapacitySection(accountCapacity), "",
    buildDuplicateTable(duplicateCheckResults, maxResults), "",
    buildConfirmedTable(confirmed, maxResults), "",
    buildFailuresTable(enrichedFailures, maxResults),
  ].join("\n");

  const { content: trimmed, pagination } = enforceTokenBudget(
    content, budget, Math.max(total, 1), Math.min(Math.max(total, 1), maxResults), 0,
  );

  // Step 7: Hints
  const hints = buildHints(summary, accountCapacity, expectedStatus);

  return { content: trimmed, hints, pagination };
};

void CardProvisioningAuditInput;
