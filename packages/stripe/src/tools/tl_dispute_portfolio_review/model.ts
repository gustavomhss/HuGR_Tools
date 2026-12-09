// Win-probability model: own history by reason (Beta-smoothed) + evidence log-odds adjustments,
// then expected value of fighting vs accepting.
import type { StripeCharge, StripeDispute } from "../../incident/types.js";
import { clamp01, round, safeDiv, smoothedRate } from "@hugr-datadog/shared/incident";
import type { DisputePortfolioReviewParams } from "./schema.js";
import type { Backtest, EvidenceFactor, ReasonStats } from "./types.js";

export const OPEN_STATUSES = new Set(["needs_response", "warning_needs_response"]);
export const CLOSED = (s: string): boolean => s === "won" || s === "lost";

export function chargeOf(d: StripeDispute): StripeCharge | null {
  return typeof d.charge === "object" && d.charge !== null ? d.charge : null;
}

export function reasonStats(history: StripeDispute[], k: number): { global: number; byReason: Map<string, ReasonStats> } {
  const closed = history.filter((d) => CLOSED(d.status));
  const wins = closed.filter((d) => d.status === "won").length;
  // Global prior itself smoothed toward 0.4 (typical merchant win rate when contested).
  const global = smoothedRate(wins, closed.length, 0.4, 10);
  const by = new Map<string, ReasonStats>();
  for (const d of closed) {
    const s = by.get(d.reason) ?? { reason: d.reason, closed: 0, won: 0, lost: 0, raw_win_rate: null, win_rate: global, amount_won: 0, amount_lost: 0 };
    s.closed++;
    if (d.status === "won") {
      s.won++;
      s.amount_won += d.amount;
    } else {
      s.lost++;
      s.amount_lost += d.amount;
    }
    by.set(d.reason, s);
  }
  for (const s of by.values()) {
    s.raw_win_rate = round(safeDiv(s.won, s.closed), 3);
    s.win_rate = round(smoothedRate(s.won, s.closed, global, k), 3);
  }
  return { global: round(global, 3), byReason: by };
}

const logit = (p: number): number => Math.log(p / (1 - p));
const sigmoid = (x: number): number => 1 / (1 + Math.exp(-x));

export interface EvidenceContext {
  duplicateSibling: boolean;
  edgeErrorAtCharge: boolean;
}

/** Evidence log-odds adjustments from the charge itself and cross-system context. */
export function evidenceFactors(d: StripeDispute, ch: StripeCharge | null, ctx: EvidenceContext): EvidenceFactor[] {
  const f: EvidenceFactor[] = [];
  const card = ch?.payment_method_details?.card;
  const fraud = d.reason === "fraudulent" || d.reason === "unrecognized";
  if (fraud && card?.three_d_secure?.result === "authenticated") f.push({ factor: "3ds_authenticated", logit: 1.5 });
  if (fraud && card?.checks?.cvc_check === "pass") f.push({ factor: "cvc_pass", logit: 0.3 });
  if (fraud && card?.checks?.cvc_check === "fail") f.push({ factor: "cvc_fail", logit: -0.8 });
  if (fraud && card?.checks?.address_postal_code_check === "pass") f.push({ factor: "avs_zip_pass", logit: 0.2 });
  const risk = ch?.outcome?.risk_level;
  if (risk === "elevated") f.push({ factor: "radar_elevated", logit: -0.4 });
  if (risk === "highest") f.push({ factor: "radar_highest", logit: -0.9 });
  if (ctx.duplicateSibling && d.reason === "duplicate") f.push({ factor: "duplicate_sibling_unrefunded", logit: -2.5 });
  if (ctx.edgeErrorAtCharge && (d.reason === "duplicate" || d.reason === "product_not_received"))
    f.push({ factor: "edge_5xx_at_charge_time", logit: -1.0 });
  if (d.evidence_details?.has_evidence) f.push({ factor: "evidence_already_staged", logit: 0.2 });
  return f;
}

export function adjust(base: number, factors: EvidenceFactor[]): number {
  const b = Math.min(0.97, Math.max(0.03, base));
  return round(clamp01(sigmoid(logit(b) + factors.reduce((a, x) => a + x.logit, 0))), 3);
}

/**
 * EV(fight) = P·amount − effort − counter_fee·(refunded_on_win ? (1−P) : 1)
 * EV(accept) = 0   (amount + dispute fee are already debited in both lose paths)
 */
export function expectedValues(amount: number, p: number, e: DisputePortfolioReviewParams["economics"]): { fight: number; accept: number } {
  const fee = e.counter_fee_cents * (e.counter_fee_refunded_on_win ? 1 - p : 1);
  return { fight: Math.round(p * amount - e.effort_cost_cents - fee), accept: 0 };
}

/** Leave-one-out Brier score of the reason model on closed history. */
export function backtest(history: StripeDispute[], k: number): Backtest {
  const closed = history.filter((d) => CLOSED(d.status));
  const n = closed.length;
  if (n === 0) return { n: 0, brier: 0, brier_baseline: 0, skill: 0 };
  const wins = closed.filter((d) => d.status === "won").length;
  const byR = new Map<string, { w: number; n: number }>();
  for (const d of closed) {
    const s = byR.get(d.reason) ?? { w: 0, n: 0 };
    s.n++;
    if (d.status === "won") s.w++;
    byR.set(d.reason, s);
  }
  let brier = 0;
  let base = 0;
  for (const d of closed) {
    const y = d.status === "won" ? 1 : 0;
    const gw = wins - y;
    const g = smoothedRate(gw, n - 1, 0.4, 10);
    const s = byR.get(d.reason) ?? { w: 0, n: 0 };
    const p = smoothedRate(s.w - y, s.n - 1, g, k);
    brier += (p - y) ** 2;
    base += (g - y) ** 2;
  }
  const b = round(brier / n, 4);
  const bb = round(base / n, 4);
  return { n, brier: b, brier_baseline: bb, skill: round(bb === 0 ? 0 : 1 - b / bb, 3) };
}
