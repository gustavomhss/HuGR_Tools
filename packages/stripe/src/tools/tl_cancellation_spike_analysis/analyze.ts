// Classification, impact pricing, onset and join for cancellation spikes.
import type { StripeCharge, StripeEvent, StripeInvoice, StripeSubscription } from "../../incident/types.js";
import { inc, round, safeDiv, topN } from "@hugr-datadog/shared/incident";
import { chargeDeclineCode, declineClass, RECOVERY_PRIOR } from "../../incident/declines.js";
import { inEpisodes } from "../../incident/infra.js";
import { subscriptionMrr } from "../../incident/mrr.js";
import { invoiceSubscription } from "./fetchers.js";
import type { CancellationRow, ChurnKind, ImpactSummary, InvoluntaryCause } from "./types.js";

export function churnKind(reason: string | null | undefined): ChurnKind {
  if (reason === "payment_failed") return "involuntary";
  if (reason === "cancellation_requested") return "voluntary";
  if (reason === "payment_disputed") return "dispute";
  return "unknown";
}

interface FailureIndex {
  /** subscription → failure timestamps + invoice ids */
  bySub: Map<string, Array<{ ts: number; invoice: string; customer: string }>>;
  /** customer → charge.failed events */
  chargesByCustomer: Map<string, Array<{ ts: number; code: string | null }>>;
}

export function indexFailures(inv: StripeEvent<StripeInvoice>[], ch: StripeEvent<StripeCharge>[]): FailureIndex {
  const bySub = new Map<string, Array<{ ts: number; invoice: string; customer: string }>>();
  for (const e of inv) {
    const sub = invoiceSubscription(e.data.object);
    if (!sub) continue;
    const arr = bySub.get(sub) ?? [];
    arr.push({ ts: e.created, invoice: e.data.object.id, customer: e.data.object.customer });
    bySub.set(sub, arr);
  }
  const chargesByCustomer = new Map<string, Array<{ ts: number; code: string | null }>>();
  for (const e of ch) {
    const c = e.data.object;
    if (!c.customer) continue;
    const arr = chargesByCustomer.get(c.customer) ?? [];
    arr.push({ ts: c.created, code: chargeDeclineCode(c) });
    chargesByCustomer.set(c.customer, arr);
  }
  return { bySub, chargesByCustomer };
}

/** Latest decline code for a customer near any of the failure timestamps (±15 min). */
function declineFor(customer: string, failures: Array<{ ts: number }>, idx: FailureIndex): string | null {
  const charges = idx.chargesByCustomer.get(customer) ?? [];
  let best: { ts: number; code: string | null } | null = null;
  for (const c of charges) {
    const near = failures.length === 0 || failures.some((f) => Math.abs(f.ts - c.ts) <= 900);
    if (near && (!best || c.ts > best.ts)) best = c;
  }
  return best?.code ?? null;
}

export function classify(
  events: StripeEvent<StripeSubscription>[],
  idx: FailureIndex,
  episodes: Array<[number, number]>,
  tolSec: number,
  planFilter?: string[],
): CancellationRow[] {
  const rows: CancellationRow[] = [];
  for (const e of events) {
    const s = e.data.object;
    if (planFilter?.length && !s.items.data.some((it) => planFilter.includes(it.price.id))) continue;
    const kind = churnKind(s.cancellation_details?.reason);
    const m = subscriptionMrr(s);
    const failures = idx.bySub.get(s.id) ?? [];
    const canceledAt = s.canceled_at ?? s.ended_at ?? e.created;
    const code = kind === "involuntary" ? declineFor(s.customer, failures, idx) : null;
    const infraLinked =
      kind === "involuntary" && episodes.length > 0 && (inEpisodes(canceledAt, episodes, tolSec) || failures.some((f) => inEpisodes(f.ts, episodes, tolSec)));
    let cause: InvoluntaryCause | null = null;
    if (kind === "involuntary") {
      const dc = declineClass(code);
      // A failure during an infra episode that is transient/unknown is attributed to infra;
      // a hard decline (funds, card data) stays with the customer even during an outage.
      cause = infraLinked && (dc === "transient" || dc === "unknown") ? "infra_blocked" : dc;
    }
    const p = kind === "involuntary" && cause ? RECOVERY_PRIOR[cause] : kind === "dispute" ? RECOVERY_PRIOR.dispute : 0;
    rows.push({
      subscription: s.id,
      customer: s.customer,
      canceled_at: canceledAt,
      kind,
      reason: s.cancellation_details?.reason ?? null,
      feedback: s.cancellation_details?.feedback ?? null,
      cause,
      decline_code: code,
      failures: failures.length,
      infra_linked: infraLinked,
      mrr: m.mrr,
      currency: m.currency,
      plan: m.plan,
      recovery_p: p,
      last_invoice: s.latest_invoice ?? failures[failures.length - 1]?.invoice ?? null,
    });
  }
  return rows;
}

export function dominantCurrency(rows: CancellationRow[], preferred?: string): string {
  if (preferred) return preferred.toLowerCase();
  const by: Record<string, number> = {};
  for (const r of rows) inc(by, r.currency, r.mrr);
  return topN(by, 1)[0]?.[0] ?? "usd";
}

export function priceImpact(
  rows: CancellationRow[],
  currency: string,
  openFailures: StripeEvent<StripeInvoice>[],
  canceledSubs: Set<string>,
  unpriced: number,
): ImpactSummary {
  const inCur = rows.filter((r) => r.currency === currency);
  const sumBy = (f: (r: CancellationRow) => boolean): number => inCur.filter(f).reduce((a, r) => a + r.mrr, 0);
  const other: Record<string, number> = {};
  for (const r of rows) if (r.currency !== currency) inc(other, r.currency, r.mrr);
  // At-risk: latest failure per still-active subscription whose invoice still has a retry scheduled.
  const latest = new Map<string, StripeInvoice>();
  for (const e of openFailures) {
    const sub = invoiceSubscription(e.data.object);
    if (!sub || canceledSubs.has(sub)) continue;
    if (e.data.object.currency.toLowerCase() !== currency) continue;
    latest.set(sub, e.data.object);
  }
  const atRisk = [...latest.values()].filter((i) => i.next_payment_attempt !== null);
  const mrrLost = sumBy(() => true);
  return {
    currency,
    mrr_lost: mrrLost,
    involuntary_mrr: sumBy((r) => r.kind === "involuntary"),
    voluntary_mrr: sumBy((r) => r.kind === "voluntary"),
    dispute_mrr: sumBy((r) => r.kind === "dispute"),
    unknown_mrr: sumBy((r) => r.kind === "unknown"),
    infra_linked_mrr: sumBy((r) => r.infra_linked),
    recoverable_mrr: Math.round(inCur.reduce((a, r) => a + r.mrr * r.recovery_p, 0)),
    at_risk_mrr: atRisk.reduce((a, i) => a + i.amount_due, 0),
    at_risk_invoices: atRisk.length,
    arr_lost: mrrLost * 12,
    other_currencies: other,
    unpriced_subscriptions: unpriced,
  };
}

export function causeTable(rows: CancellationRow[], currency: string) {
  const inv = rows.filter((r) => r.kind === "involuntary");
  const groups = new Map<InvoluntaryCause, CancellationRow[]>();
  for (const r of inv) if (r.cause) groups.set(r.cause, [...(groups.get(r.cause) ?? []), r]);
  return [...groups.entries()]
    .map(([cause, rs]) => {
      const codes: Record<string, number> = {};
      for (const r of rs) inc(codes, r.decline_code ?? "none");
      const cur = rs.filter((r) => r.currency === currency);
      return {
        cause,
        count: rs.length,
        share: round(safeDiv(rs.length, inv.length), 3),
        mrr: cur.reduce((a, r) => a + r.mrr, 0),
        recoverable_mrr: Math.round(cur.reduce((a, r) => a + r.mrr * r.recovery_p, 0)),
        top_codes: topN(codes, 3),
      };
    })
    .sort((a, b) => b.count - a.count);
}

export function planTable(rows: CancellationRow[], currency: string) {
  const by = new Map<string, { plan: string; count: number; mrr: number }>();
  for (const r of rows) {
    const g = by.get(r.plan) ?? { plan: r.plan, count: 0, mrr: 0 };
    g.count++;
    if (r.currency === currency) g.mrr += r.mrr;
    by.set(r.plan, g);
  }
  return [...by.values()].sort((a, b) => b.mrr - a.mrr).slice(0, 8);
}
