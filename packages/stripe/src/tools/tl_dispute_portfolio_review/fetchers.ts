// Phase 1: dispute history (required). Phase 2: per-dispute cross-system checks (optional, bounded).
import type { StripeCharge, StripeDispute, ListResult } from "../../incident/types.js";
import type { DataGap } from "@hugr-datadog/shared/incident";
import { bucketIndex } from "@hugr-datadog/shared/incident";
import type { StripeToolContext } from "../../incident/context.js";
import type { DisputePortfolioReviewParams } from "./schema.js";

export function fetchDisputes(ctx: StripeToolContext, gte: number, lt: number, maxPages: number): Promise<ListResult<StripeDispute>> | null {
  const s = ctx.clients.stripe;
  if (!s) return null;
  return s.list<StripeDispute>("/v1/disputes", { "created[gte]": gte, "created[lt]": lt, expand: ["data.charge"] }, maxPages);
}

export interface DisputeChecks {
  duplicateSibling: Map<string, boolean>;
  edgeError: Map<string, boolean>;
  checked: number;
  gaps: DataGap[];
  sources: string[];
}

/** Sibling succeeded charge: same customer + amount within 10 min, not fully refunded. */
export function hasDuplicateSibling(ch: StripeCharge, others: StripeCharge[]): boolean {
  return others.some(
    (o) => o.id !== ch.id && o.status === "succeeded" && o.amount === ch.amount && Math.abs(o.created - ch.created) <= 600 && o.amount_refunded < o.amount,
  );
}

export async function crossChecks(ctx: StripeToolContext, p: DisputePortfolioReviewParams, targets: Array<{ dispute: StripeDispute; charge: StripeCharge }>): Promise<DisputeChecks> {
  const out: DisputeChecks = { duplicateSibling: new Map(), edgeError: new Map(), checked: targets.length, gaps: [], sources: [] };
  const { stripe, cloudflare, datadog } = ctx.clients;
  const fail: Record<string, { n: number; last: string }> = {};
  const note = (src: string, err: unknown): void => {
    const f = (fail[src] ??= { n: 0, last: "" });
    f.n++;
    f.last = err instanceof Error ? err.message : String(err);
  };
  await Promise.allSettled(
    targets.map(async ({ dispute, charge }) => {
      const tasks: Array<Promise<void>> = [];
      if (stripe && dispute.reason === "duplicate" && charge.customer) {
        tasks.push(
          stripe
            .get<{ data: StripeCharge[] }>("/v1/charges", { customer: charge.customer, "created[gte]": charge.created - 3600, "created[lt]": charge.created + 3600, limit: 100 })
            .then((r) => void out.duplicateSibling.set(dispute.id, hasDuplicateSibling(charge, r.data)))
            .catch((e) => note("stripe_sibling_charges", e)),
        );
      }
      const w = { start: charge.created - 1800, end: charge.created + 1800 };
      const near = (i: number): boolean => Math.abs(i - (bucketIndex(charge.created, w, 300) ?? 0)) <= 2;
      if (cloudflare && p.cf_zone_tag) {
        tasks.push(
          cloudflare
            .edgeTimeline({ zoneTag: p.cf_zone_tag, window: w, paths: p.cf_paths }, 300)
            .then((t) => {
              const hit = t.errRate.some((r, i) => near(i) && r >= p.edge_min_error_rate && (t.err5xx[i] ?? 0) >= 3);
              out.edgeError.set(dispute.id, (out.edgeError.get(dispute.id) ?? false) || hit);
            })
            .catch((e) => note("cloudflare", e)),
        );
      }
      if (datadog && p.dd_metric_query) {
        tasks.push(
          datadog
            .metricTimeline(p.dd_metric_query, w, 300)
            .then((t) => {
              const sorted = [...t.values].sort((a, b) => a - b);
              const med = sorted[Math.floor(sorted.length / 2)] ?? 0;
              const hit = t.values.some((v, i) => near(i) && v > 0 && v >= 3 * Math.max(med, 1));
              out.edgeError.set(dispute.id, (out.edgeError.get(dispute.id) ?? false) || hit);
            })
            .catch((e) => note("datadog", e)),
        );
      }
      await Promise.all(tasks);
    }),
  );
  if (cloudflare && p.cf_zone_tag) out.sources.push("cloudflare");
  else out.gaps.push({ source: "cloudflare", reason: "not_configured", detail: "credentials/config not provided", impact: "duplicate/product_not_received disputes not checked against checkout 5xx at charge time", required: false });
  if (datadog && p.dd_metric_query) out.sources.push("datadog");
  else out.gaps.push({ source: "datadog", reason: "not_configured", detail: "credentials/config not provided", impact: "no app-error check at charge time", required: false });
  for (const [src, f] of Object.entries(fail)) {
    out.gaps.push({ source: src, reason: "failed", detail: `${f.n}/${targets.length} checks failed: ${f.last.slice(0, 200)}`, impact: "some disputes scored without cross-system evidence", required: false });
  }
  return out;
}
