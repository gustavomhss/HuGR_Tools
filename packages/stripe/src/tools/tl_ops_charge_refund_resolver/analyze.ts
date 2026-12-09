// Duplicate-charge clustering, orphaned-charge classification and refund diagnostics.
import type { StripeCharge, StripeRefund } from "../../incident/types.js";
import { iso, round } from "@hugr-datadog/shared/incident";
import { inEpisodes } from "../../incident/infra.js";
import type { OpsChargeRefundResolverParams } from "./schema.js";
import type { ClusterPattern, ClusterState, DuplicateCluster, RefundIssue } from "./types.js";

/** Payer identity: customer → card fingerprint → billing email. */
export function payerKey(c: StripeCharge): string | null {
  return c.customer ?? c.payment_method_details?.card?.fingerprint ?? c.billing_details?.email ?? null;
}

export function clusterDuplicates(
  charges: StripeCharge[],
  refunds: StripeRefund[],
  episodes: Array<[number, number]>,
  tolSec: number,
  p: OpsChargeRefundResolverParams,
): DuplicateCluster[] {
  const ok = charges.filter((c) => c.status === "succeeded" && c.paid);
  const groups = new Map<string, StripeCharge[]>();
  for (const c of ok) {
    const k = payerKey(c);
    if (!k) continue;
    const key = `${k}|${c.amount}|${c.currency}`;
    groups.set(key, [...(groups.get(key) ?? []), c]);
  }
  const refundsByCharge = new Map<string, StripeRefund[]>();
  for (const r of refunds) if (r.charge) refundsByCharge.set(r.charge, [...(refundsByCharge.get(r.charge) ?? []), r]);

  const out: DuplicateCluster[] = [];
  for (const [key, list] of groups) {
    list.sort((a, b) => a.created - b.created);
    let cur: StripeCharge[] = [];
    const flush = (): void => {
      if (cur.length >= 2) out.push(describeCluster(key.split("|")[0] ?? "", cur, refundsByCharge, episodes, tolSec, p));
      cur = [];
    };
    for (const c of list) {
      const last = cur[cur.length - 1];
      if (last && c.created - last.created > p.duplicate_window_sec) flush();
      cur.push(c);
    }
    flush();
  }
  return out.sort((a, b) => b.excess_open - a.excess_open || a.first_at.localeCompare(b.first_at));
}

function describeCluster(
  payer: string,
  cs: StripeCharge[],
  refundsByCharge: Map<string, StripeRefund[]>,
  episodes: Array<[number, number]>,
  tolSec: number,
  p: OpsChargeRefundResolverParams,
): DuplicateCluster {
  const first = cs[0] as StripeCharge;
  const extra = cs.slice(1);
  const gap = (cs[1]?.created ?? first.created) - first.created;
  const key = p.order_metadata_key;
  const orders = key ? new Set(cs.map((c) => c.metadata?.[key]).filter((x): x is string => Boolean(x))) : new Set<string>();
  const infra = episodes.length > 0 && cs.some((c) => inEpisodes(c.created, episodes, tolSec));
  let pattern: ClusterPattern;
  let why: string;
  if (key && orders.size === cs.length) {
    pattern = "DISTINCT_ORDERS";
    why = `each charge has its own ${key} → separate purchases, not a duplicate`;
  } else if (infra) {
    pattern = "ORPHANED_CHARGE";
    why = `charge succeeded at Stripe during an edge/app error episode; client saw a failure and retried after ${gap}s`;
  } else if (gap <= p.double_submit_sec) {
    pattern = "CLIENT_DOUBLE_SUBMIT";
    why = `second charge ${gap}s after the first with no infra errors → double click / double submit`;
  } else {
    pattern = "RETRY_WITHOUT_IDEMPOTENCY";
    why = `retry ${gap}s later created a new PaymentIntent (no idempotency key reuse)`;
  }
  const refunded = (c: StripeCharge): number => c.amount_refunded;
  const refunding = (c: StripeCharge): boolean => (refundsByCharge.get(c.id) ?? []).some((r) => r.status === "pending" || r.status === "requires_action");
  const excessTotal = extra.reduce((a, c) => a + c.amount, 0);
  const excessOpen = pattern === "DISTINCT_ORDERS" ? 0 : extra.reduce((a, c) => a + Math.max(0, c.amount - refunded(c)), 0);
  // If the FIRST charge was refunded instead of an extra, count that refund too.
  const firstRefund = refunded(first);
  const open = Math.max(0, excessOpen - firstRefund);
  let state: ClusterState;
  if (cs.some((c) => c.disputed)) state = "DISPUTED";
  else if (pattern === "DISTINCT_ORDERS" || open === 0) state = "RESOLVED";
  else if (cs.some(refunding)) state = "REFUND_IN_PROGRESS";
  else state = "OPEN";
  return {
    payer,
    customer: first.customer,
    currency: first.currency,
    amount: first.amount,
    charges: cs.map((c) => c.id),
    first_at: iso(first.created) ?? "",
    gap_sec: gap,
    pattern,
    state,
    infra_linked: infra,
    excess_open: state === "RESOLVED" ? 0 : open,
    excess_total: excessTotal,
    refund_candidates: state === "OPEN" ? extra.filter((c) => c.amount_refunded < c.amount && !c.disputed).map((c) => c.id) : [],
    why,
  };
}

/** Succeeded charges inside an infra episode that lack the order id metadata. */
export function paidNoOrder(charges: StripeCharge[], key: string | undefined, episodes: Array<[number, number]>, tolSec: number, clustered: Set<string>) {
  if (!key) return [];
  return charges
    .filter((c) => c.status === "succeeded" && !c.metadata?.[key] && !clustered.has(c.id) && inEpisodes(c.created, episodes, tolSec))
    .map((c) => ({ charge: c.id, amount: c.amount, at: iso(c.created) ?? "" }));
}

const REFUND_FIX: Record<string, string> = {
  expired_or_canceled_card: "Card closed: pay the customer out-of-band (bank transfer / credit) and record it.",
  lost_or_stolen_card: "Card reported lost: issue store credit or bank transfer; do not retry to the card.",
  insufficient_funds: "Your Stripe balance was insufficient: top up the balance, then recreate the refund.",
  declined: "Issuer declined the refund: retry once; otherwise refund out-of-band.",
  merchant_request: "Canceled by you: confirm intent and recreate if still owed.",
  unknown: "Contact Stripe support with the refund id; meanwhile consider out-of-band refund.",
};

export function refundIssues(refunds: StripeRefund[], nowSec: number, stuckHours: number): RefundIssue[] {
  const out: RefundIssue[] = [];
  for (const r of refunds) {
    const age = round((nowSec - r.created) / 3600, 1);
    let kind: RefundIssue["kind"] | null = null;
    if (r.status === "failed") kind = "FAILED";
    else if (r.status === "requires_action") kind = "REQUIRES_ACTION";
    else if (r.status === "pending" && age > stuckHours) kind = "STUCK_PENDING";
    if (!kind) continue;
    const fr = r.failure_reason ?? null;
    out.push({
      refund: r.id,
      charge: r.charge,
      amount: r.amount,
      currency: r.currency,
      status: r.status,
      age_hours: age,
      kind,
      failure_reason: fr,
      fix:
        kind === "FAILED"
          ? (REFUND_FIX[fr ?? "unknown"] ?? REFUND_FIX.unknown ?? "")
          : kind === "REQUIRES_ACTION"
            ? "Refund needs customer bank details (e.g. some local methods): send the refund instructions email via the Dashboard."
            : `Pending ${age}h (> ${stuckHours}h): card refunds can take 5–10 business days to post; share the ARN from the Dashboard with the customer, escalate to Stripe if > 10 business days.`,
    });
  }
  return out.sort((a, b) => b.amount - a.amount);
}
