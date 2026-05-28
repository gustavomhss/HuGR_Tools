// ─── Imports ─────────────────────────────────────────────────────

import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { StripeClient } from "../../adapter/client.js";
import { TransactionDisputeEvidenceChainInput } from "./schema.js";
import type {
  TransactionDisputeEvidenceChainParams,
  IssuingDisputeRecord,
  IssuingTransactionRecord,
  IssuingAuthorizationRecord,
  IssuingDisputeListResponse,
  TimelineEvent,
  ChainSummary,
} from "./types.js";
import { enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { noDataError, isFeatureNotActivatedError, featureNotActivatedResult } from "../../formatter/errors.js";

// ─── Local 404 guard ─────────────────────────────────────────────
// The StripeClient adapter (client.ts) throws ToolExecutionError from
// @hugr/kernel/formatter, which is a different class than the local
// ToolExecutionError in ../../formatter/errors.ts. isFeatureNotActivatedError
// uses instanceof against the local class and therefore misses adapter-thrown
// errors. This duck-type helper covers that gap for Issuing 404s only.

function isIssuingFeatureError(err: unknown): string | null {
  if (
    err !== null &&
    typeof err === "object" &&
    "code" in err &&
    "message" in err
  ) {
    const code = (err as { code: unknown }).code;
    const msg = (err as { message: unknown }).message;
    if (
      (typeof code === "string" && code.startsWith("api_error_404")) ||
      (typeof msg === "string" &&
        (msg.includes("No such issuing") ||
          msg.includes("not set up to use Issuing")))
    ) {
      return "Stripe Issuing is not activated or the requested Issuing resource does not exist. Enable Issuing at https://dashboard.stripe.com/issuing/overview";
    }
  }
  return null;
}

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchDisputeById(
  ctx: ToolContext<StripeClient>,
  disputeId: string,
): Promise<IssuingDisputeRecord> {
  return ctx.provider.get<IssuingDisputeRecord>(
    `/v1/issuing/disputes/${disputeId}`,
    {},
  );
}

async function fetchTransaction(
  ctx: ToolContext<StripeClient>,
  transactionId: string,
): Promise<IssuingTransactionRecord> {
  return ctx.provider.get<IssuingTransactionRecord>(
    `/v1/issuing/transactions/${transactionId}`,
    {},
  );
}

async function fetchDisputeList(
  ctx: ToolContext<StripeClient>,
  transactionId: string,
): Promise<IssuingDisputeListResponse> {
  return ctx.provider.get<IssuingDisputeListResponse>("/v1/issuing/disputes", {
    transaction: transactionId,
    limit: "10",
  });
}

async function fetchAuthorization(
  ctx: ToolContext<StripeClient>,
  authorizationId: string,
): Promise<IssuingAuthorizationRecord> {
  return ctx.provider.get<IssuingAuthorizationRecord>(
    `/v1/issuing/authorizations/${authorizationId}`,
    {},
  );
}

// ─── Compute helpers ─────────────────────────────────────────────

function computeChainSummary(
  dispute: IssuingDisputeRecord | null,
  transaction: IssuingTransactionRecord,
  authorization: IssuingAuthorizationRecord,
): ChainSummary {
  const chainIntegrity =
    dispute !== null
      ? dispute.transaction === transaction.id &&
        transaction.authorization === authorization.id
      : false;
  const amountMatch =
    dispute !== null ? dispute.amount === authorization.amount : null;
  const authorizationOutcome = authorization.approved ? "approved" : "declined";
  const nowSec = Math.floor(Date.now() / 1000);
  const disputeAgeDays =
    dispute !== null
      ? Math.floor((nowSec - dispute.created) / 86400)
      : null;
  const disputeStatus = dispute !== null ? dispute.status : "no_dispute_found";
  const evidenceReason =
    dispute !== null ? (dispute.evidence.reason ?? null) : null;
  return {
    chain_integrity: chainIntegrity,
    amount_match: amountMatch,
    authorization_outcome: authorizationOutcome,
    dispute_age_days: disputeAgeDays,
    dispute_status: disputeStatus,
    evidence_reason: evidenceReason,
  };
}

function buildTimeline(
  dispute: IssuingDisputeRecord | null,
  transaction: IssuingTransactionRecord,
  authorization: IssuingAuthorizationRecord,
): TimelineEvent[] {
  const events: TimelineEvent[] = [
    {
      timestamp: authorization.created,
      event: "Authorization created",
      entity: "IssuingAuthorization",
      id: authorization.id,
      amount: authorization.amount,
      currency: authorization.currency,
      outcome: authorization.approved ? "approved" : "declined",
    },
    {
      timestamp: transaction.created,
      event: "Transaction settled",
      entity: "IssuingTransaction",
      id: transaction.id,
      amount: transaction.amount,
      currency: transaction.currency,
      merchant: transaction.merchant_data.name,
    },
  ];
  if (dispute !== null) {
    events.push({
      timestamp: dispute.created,
      event: "Dispute opened",
      entity: "IssuingDispute",
      id: dispute.id,
      amount: dispute.amount,
      currency: dispute.currency,
      status: dispute.status,
    });
  }
  return events.sort((a, b) => a.timestamp - b.timestamp);
}

// ─── Format helpers ───────────────────────────────────────────────

function formatAmount(amount: number, currency: string): string {
  return `${(amount / 100).toFixed(2)} ${currency.toUpperCase()}`;
}

function formatTs(ts: number): string {
  return new Date(ts * 1000).toISOString();
}

function formatChainSummarySection(summary: ChainSummary): string {
  const lines = [
    `Chain Integrity: ${String(summary.chain_integrity)}`,
    `Amount Match: ${summary.amount_match !== null ? String(summary.amount_match) : "n/a"}`,
    `Authorization Outcome: ${summary.authorization_outcome}`,
    `Dispute Status: ${summary.dispute_status}`,
    `Dispute Age (days): ${summary.dispute_age_days !== null ? String(summary.dispute_age_days) : "n/a"}`,
    `Evidence Reason: ${summary.evidence_reason ?? "n/a"}`,
  ];
  return lines.join("\n");
}

function formatTimelineSection(events: TimelineEvent[]): string {
  return events
    .map((e) => {
      const base = `${formatTs(e.timestamp)} | ${e.event} (${e.id}) | ${formatAmount(e.amount, e.currency)}`;
      const extra = e.outcome ?? e.merchant ?? e.status ?? "";
      return extra ? `${base} | ${extra}` : base;
    })
    .join("\n");
}

function formatDisputeSection(dispute: IssuingDisputeRecord | null): string {
  if (dispute === null) return "No dispute record for this transaction.";
  return [
    `ID: ${dispute.id}`,
    `Status: ${dispute.status}`,
    `Amount: ${formatAmount(dispute.amount, dispute.currency)}`,
    `Transaction FK: ${dispute.transaction}`,
    `Evidence Reason: ${dispute.evidence.reason}`,
    `Created: ${formatTs(dispute.created)}`,
    `Live Mode: ${String(dispute.livemode)}`,
  ].join("\n");
}

function formatTransactionSection(tx: IssuingTransactionRecord): string {
  return [
    `ID: ${tx.id}`,
    `Amount: ${formatAmount(tx.amount, tx.currency)}`,
    `Authorization FK: ${tx.authorization}`,
    `Card: ${tx.card}`,
    `Cardholder: ${tx.cardholder}`,
    `Merchant: ${tx.merchant_data.name} (${tx.merchant_data.category}) | ${tx.merchant_data.city}, ${tx.merchant_data.country}`,
    `Type: ${tx.type}`,
    `Created: ${formatTs(tx.created)}`,
  ].join("\n");
}

function formatAuthorizationSection(auth: IssuingAuthorizationRecord): string {
  return [
    `ID: ${auth.id}`,
    `Status: ${auth.status}`,
    `Amount: ${formatAmount(auth.amount, auth.currency)}`,
    `Approved: ${String(auth.approved)}`,
    `Authorization Method: ${auth.authorization_method}`,
    `Card: ${auth.card}`,
    `Cardholder: ${auth.cardholder}`,
    `Merchant: ${auth.merchant_data.name} (${auth.merchant_data.category}) | ${auth.merchant_data.city}, ${auth.merchant_data.country}`,
    `Created: ${formatTs(auth.created)}`,
  ].join("\n");
}

function buildHints(
  dispute: IssuingDisputeRecord | null,
  authorization: IssuingAuthorizationRecord,
  summary: ChainSummary,
  disputeId: string | undefined,
  transactionId: string | undefined,
): string[] {
  const hints: string[] = [
    "IssuingDispute statuses: unsubmitted, submitted, won, lost, expired",
    "IssuingAuthorization status: pending, closed, reversed",
    "IssuingAuthorization.approved: true means the original authorization was approved by the network; false means it was declined",
    "ADAPTIVE mode: provide dispute_id for dispute-first entry (dispute_resolution_specialist) or transaction_id for transaction-first entry (spend_reconciliation_analyst) — exactly one must be provided",
  ];
  if (dispute !== null && dispute.status === "unsubmitted") {
    hints.push(
      `Dispute ${dispute.id} is unsubmitted — evidence can still be added and submitted via the Stripe Dashboard or API before the deadline`,
    );
  }
  if (dispute !== null && dispute.status === "submitted") {
    hints.push(
      `Dispute ${dispute.id} has been submitted — awaiting card network decision; no further evidence can be added`,
    );
  }
  if (dispute !== null && dispute.status === "won") {
    hints.push(
      `Dispute ${dispute.id} was won — the disputed amount has been returned to the cardholder`,
    );
  }
  if (dispute !== null && dispute.status === "lost") {
    hints.push(
      `Dispute ${dispute.id} was lost — the disputed amount was not recovered`,
    );
  }
  if (!summary.chain_integrity && dispute !== null) {
    hints.push(
      "Chain integrity check failed — foreign key mismatch detected between dispute.transaction and transaction.id or transaction.authorization and authorization.id; verify entity references are correct",
    );
  }
  if (dispute === null) {
    const txId = transactionId ?? disputeId ?? "unknown";
    hints.push(
      `No dispute found for transaction ${txId} — this transaction has not been disputed yet`,
    );
  }
  if (summary.amount_match === false) {
    hints.push(
      "Dispute amount does not match authorization amount — a partial dispute may be in progress",
    );
  }
  if (!authorization.approved) {
    hints.push(
      "The original authorization was declined — if a transaction was still captured, this may indicate a force capture or processing anomaly",
    );
  }
  return hints;
}

// ─── Handler ─────────────────────────────────────────────────────

export const transactionDisputeEvidenceChainHandler: ToolHandler = async (
  rawParams,
  ctx,
) => {
  const params = rawParams as unknown as TransactionDisputeEvidenceChainParams;

  // ── Step 1: Determine entry mode (t1) ──────────────────────
  const { dispute_id: disputeId, transaction_id: transactionId } = params;
  if (!disputeId && !transactionId) {
    throw noDataError(
      "IssuingDispute",
      "at least one of dispute_id or transaction_id must be provided",
    );
  }
  if (disputeId && transactionId) {
    throw noDataError(
      "IssuingDispute",
      "only one of dispute_id or transaction_id may be provided at a time",
    );
  }
  const entryMode = disputeId ? "dispute_first" : "transaction_first";

  // ── Step 2: Fetch data ──────────────────────────────────────
  let disputeRecord: IssuingDisputeRecord | null = null;
  let transactionRecord: IssuingTransactionRecord;
  let authorizationRecord: IssuingAuthorizationRecord;

  if (entryMode === "dispute_first") {
    try {
      disputeRecord = await fetchDisputeById(ctx, disputeId!);
    } catch (err) {
      const activationMsg = isFeatureNotActivatedError(err) ?? isIssuingFeatureError(err);
      if (activationMsg) return featureNotActivatedResult("Transaction Dispute Evidence Chain", activationMsg);
      throw err;
    }
    transactionRecord = await fetchTransaction(ctx, disputeRecord.transaction);
    authorizationRecord = await fetchAuthorization(
      ctx,
      transactionRecord.authorization,
    );
  } else {
    try {
      transactionRecord = await fetchTransaction(ctx, transactionId!);
    } catch (err) {
      const activationMsg = isFeatureNotActivatedError(err) ?? isIssuingFeatureError(err);
      if (activationMsg) return featureNotActivatedResult("Transaction Dispute Evidence Chain", activationMsg);
      throw err;
    }
    const [r3, r4] = await Promise.allSettled([
      fetchDisputeList(ctx, transactionRecord.id),
      fetchAuthorization(ctx, transactionRecord.authorization),
    ]);
    if (r4.status === "rejected") {
      throw noDataError(
        "IssuingAuthorization",
        `authorization lookup failed for ${transactionRecord.authorization}`,
      );
    }
    authorizationRecord = r4.value;
    if (r3.status === "fulfilled" && r3.value.data.length > 0) {
      const sorted = [...r3.value.data].sort(
        (a, b) => b.created - a.created,
      );
      disputeRecord = sorted[0] ?? null;
    }
  }

  // ── Step 3: Transform (t5, t6, t7) ─────────────────────────
  const chainSummary = computeChainSummary(
    disputeRecord,
    transactionRecord,
    authorizationRecord,
  );
  const timeline = buildTimeline(
    disputeRecord,
    transactionRecord,
    authorizationRecord,
  );

  // ── Step 4: Format output ───────────────────────────────────
  const budget = getTokenBudget("detailed");
  const authId = authorizationRecord.id;
  const txId = transactionRecord.id;
  const dspId = disputeRecord?.id ?? "none";
  const contextLine = `Evidence chain [${entryMode}]: dispute ${dspId} → transaction ${txId} → authorization ${authId}`;

  const content = [
    contextLine,
    "",
    "## Evidence Chain Summary",
    formatChainSummarySection(chainSummary),
    "",
    "## Chain Timeline",
    formatTimelineSection(timeline),
    "",
    "## Dispute Details",
    formatDisputeSection(disputeRecord),
    "",
    "## Transaction Details",
    formatTransactionSection(transactionRecord),
    "",
    "## Authorization Details",
    formatAuthorizationSection(authorizationRecord),
  ].join("\n");

  const { content: trimmed, pagination } = enforceTokenBudget(
    content,
    budget,
    timeline.length,
    timeline.length,
    0,
  );

  // ── Step 5: Hints ───────────────────────────────────────────
  const hints = buildHints(
    disputeRecord,
    authorizationRecord,
    chainSummary,
    disputeId,
    transactionId,
  );

  return { content: trimmed, hints, pagination };
};

void TransactionDisputeEvidenceChainInput;
