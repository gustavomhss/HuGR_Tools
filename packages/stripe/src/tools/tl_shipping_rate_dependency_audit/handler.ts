import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { StripeClient } from "../../adapter/client.js";
import { ShippingRateDependencyAuditInput } from "./schema.js";
import type {
  ShippingRateDependencyAuditParams,
  ShippingRate,
  ShippingRateListResponse,
  PaymentLinkBase,
  PaymentLinkListResponse,
  EnrichedLink,
  DependencyEntry,
  OrphanedRef,
  ShippingOption,
} from "./types.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/stripe-output.js";
import { noDataError } from "../../adapter/stripe-errors.js";

// ─── Internal helpers ────────────────────────────────────────────

function extractRateId(option: ShippingOption): string {
  const rate = option.shipping_rate;
  if (typeof rate === "string") return rate;
  return rate.id;
}

function formatAmount(rate: ShippingRate): string {
  if (rate.fixed_amount) {
    const dollars = (rate.fixed_amount.amount / 100).toFixed(2);
    return `$${dollars} ${rate.fixed_amount.currency.toUpperCase()}`;
  }
  return "variable";
}

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchShippingRates(
  ctx: ToolContext<StripeClient>,
  params: ShippingRateDependencyAuditParams,
): Promise<ShippingRateListResponse> {
  const queryParams: Record<string, string> = { limit: "100" };
  if (params.active_rates_only) queryParams["active"] = "true";
  return ctx.provider.get<ShippingRateListResponse>("/v1/shipping_rates", queryParams);
}

async function fetchPaymentLinks(
  ctx: ToolContext<StripeClient>,
  params: ShippingRateDependencyAuditParams,
): Promise<PaymentLinkListResponse> {
  const queryParams: Record<string, string> = { limit: "100" };
  if (!params.include_inactive_links) queryParams["active"] = "true";
  return ctx.provider.get<PaymentLinkListResponse>("/v1/payment_links", queryParams);
}

async function fetchPaymentLinkDetail(ctx: ToolContext<StripeClient>, linkId: string): Promise<PaymentLinkBase> {
  return ctx.provider.get<PaymentLinkBase>(`/v1/payment_links/${linkId}`, {});
}

// ─── Transformation helpers ──────────────────────────────────────

function buildTargetRatesMap(
  rates: ShippingRate[],
  params: ShippingRateDependencyAuditParams,
): Map<string, ShippingRate> {
  let filtered = rates;
  if (params.active_rates_only) filtered = filtered.filter(r => r.active);
  if (params.shipping_rate_ids && params.shipping_rate_ids.length > 0) {
    const ids = new Set(params.shipping_rate_ids);
    filtered = filtered.filter(r => ids.has(r.id));
  }
  return new Map(filtered.map(r => [r.id, r]));
}

function splitLinks(links: PaymentLinkBase[]): {
  linksWithShipping: PaymentLinkBase[];
  linksWithoutShipping: PaymentLinkBase[];
} {
  return {
    linksWithShipping: links.filter(l => l.shipping_options?.length > 0),
    linksWithoutShipping: links.filter(l => !l.shipping_options?.length),
  };
}

function enrichLinks(
  linksWithShipping: PaymentLinkBase[],
  c3Results: PromiseSettledResult<PaymentLinkBase>[],
): EnrichedLink[] {
  return linksWithShipping.map((link, i) => {
    const result = c3Results[i];
    if (result?.status === "fulfilled") return { ...result.value, enrichmentFailed: false };
    return { ...link, enrichmentFailed: true };
  });
}

function buildDependencyMap(
  targetRatesMap: Map<string, ShippingRate>,
  enrichedLinks: EnrichedLink[],
): Map<string, DependencyEntry> {
  const map = new Map<string, DependencyEntry>();
  for (const [id, rate] of targetRatesMap) map.set(id, { rate, linkedLinks: [] });
  for (const link of enrichedLinks) {
    for (const option of link.shipping_options ?? []) {
      const entry = map.get(extractRateId(option));
      if (entry) entry.linkedLinks.push({ id: link.id, url: link.url, active: link.active });
    }
  }
  return map;
}

function findOrphanedRefs(
  enrichedLinks: EnrichedLink[],
  targetRatesMap: Map<string, ShippingRate>,
): OrphanedRef[] {
  const seen = new Set<string>();
  const refs: OrphanedRef[] = [];
  for (const link of enrichedLinks) {
    for (const option of link.shipping_options ?? []) {
      const rateId = extractRateId(option);
      if (!targetRatesMap.has(rateId)) {
        const key = `${link.id}:${rateId}`;
        if (!seen.has(key)) {
          seen.add(key);
          refs.push({ linkId: link.id, url: link.url, linkActive: link.active, orphanedRateId: rateId });
        }
      }
    }
  }
  return refs;
}

function sortDependencies(dependencyMap: Map<string, DependencyEntry>): DependencyEntry[] {
  return Array.from(dependencyMap.values()).sort((a, b) => {
    const diff = b.linkedLinks.length - a.linkedLinks.length;
    return diff !== 0 ? diff : a.rate.id.localeCompare(b.rate.id);
  });
}

// ─── Output helpers ───────────────────────────────────────────────

function buildOrphanSection(orphanedRefs: OrphanedRef[]): string {
  if (orphanedRefs.length === 0) return "No orphaned rate references found.";
  const headers = ["Payment Link ID", "URL", "Link Active", "Orphaned Rate ID"];
  const rows: Record<string, string>[] = orphanedRefs.map(ref => ({
    "Payment Link ID": ref.linkId,
    "URL": ref.url,
    "Link Active": String(ref.linkActive),
    "Orphaned Rate ID": ref.orphanedRateId,
  }));
  return formatCSV(headers, rows);
}

function buildContent(
  shownDeps: DependencyEntry[],
  orphanedRefs: OrphanedRef[],
  linksWithoutShipping: PaymentLinkBase[],
  rateCount: number,
  linkCount: number,
  dependencyCount: number,
): string {
  const contextLine = `Audited ${rateCount} shipping rates across ${linkCount} payment links — ${dependencyCount} dependencies found, ${orphanedRefs.length} orphaned references detected.`;
  const depHeaders = ["Rate ID", "Display Name", "Amount", "Active", "# Linked Links", "Link IDs"];
  const depRows: Record<string, string>[] = shownDeps.map(entry => ({
    "Rate ID": entry.rate.id,
    "Display Name": entry.rate.display_name,
    "Amount": formatAmount(entry.rate),
    "Active": String(entry.rate.active),
    "# Linked Links": String(entry.linkedLinks.length),
    "Link IDs": entry.linkedLinks.map(l => l.id).join(", "),
  }));
  const noShippingSection = linksWithoutShipping.length > 0
    ? linksWithoutShipping.map(l => `- ${l.id} (${l.url})`).join("\n")
    : "All payment links have shipping configured.";
  return [
    contextLine, "",
    "## Dependency Manifest", formatCSV(depHeaders, depRows), "",
    "## Orphaned Rate References", buildOrphanSection(orphanedRefs), "",
    "## Payment Links Without Shipping", noShippingSection,
  ].join("\n");
}

function buildHints(orphanedCount: number, unlinkedRateCount: number, enrichmentFailedCount: number): string[] {
  const hints: string[] = [
    "ShippingRate active field: true = rate is available for use, false = archived but may still be referenced in existing PaymentLinks.",
    "No server-side filter exists for PaymentLink by ShippingRate ID — all PaymentLinks are fetched and inspected client-side (O(N) full scan).",
    "PaymentLinks referencing an archived (active=false) ShippingRate may display $0 shipping or cause checkout errors for customers.",
    "A ShippingRate with zero linked PaymentLinks is safe to update or archive without impacting any live checkout flows.",
  ];
  if (orphanedCount > 0) {
    hints.push(`${orphanedCount} PaymentLink(s) reference inactive or missing shipping rate IDs — these links may display $0 shipping or fail at checkout. Investigate before updating rates.`);
  }
  if (unlinkedRateCount > 0) {
    hints.push(`${unlinkedRateCount} shipping rate(s) have zero PaymentLink dependencies and can be safely updated or archived without impacting any live checkout flow.`);
  }
  if (enrichmentFailedCount > 0) {
    hints.push(`${enrichmentFailedCount} PaymentLink(s) could not be fully inspected (GET_ONE failed) — dependency data for those links is based on partial LIST response only. Re-run for complete accuracy.`);
  }
  return hints;
}

// ─── Handler ─────────────────────────────────────────────────────

export const shippingRateDependencyAuditHandler = async (rawParams: Record<string, unknown>, ctx: ToolContext<StripeClient>): Promise<ToolResult> => {
  const params = rawParams as unknown as ShippingRateDependencyAuditParams;

  // 1. Fetch c1 and c2 in parallel (both CRITICAL)
  const [r1, r2] = await Promise.allSettled([
    fetchShippingRates(ctx, params),
    fetchPaymentLinks(ctx, params),
  ]);
  if (r1.status === "rejected") throw r1.reason as Error;
  if (r2.status === "rejected") throw r2.reason as Error;
  const rates = r1.value.data;
  const links = r2.value.data;
  if (rates.length === 0) throw noDataError("ShippingRate", "active shipping rates");

  // 2. Transform
  const targetRatesMap = buildTargetRatesMap(rates, params);
  if (targetRatesMap.size === 0) throw noDataError("ShippingRate", "scoped shipping rates");
  const { linksWithShipping, linksWithoutShipping } = splitLinks(links);
  const c3Results = await Promise.allSettled(
    linksWithShipping.map(l => fetchPaymentLinkDetail(ctx, l.id)),
  );
  const enrichedLinks = enrichLinks(linksWithShipping, c3Results);
  const dependencyMap = buildDependencyMap(targetRatesMap, enrichedLinks);
  const orphanedRefs = findOrphanedRefs(enrichedLinks, targetRatesMap);
  const sortedDeps = sortDependencies(dependencyMap);

  // 3. Format
  const budget = getTokenBudget("concise", ctx.env);
  const maxResults = getMaxResults("concise");
  const shownDeps = sortedDeps.slice(0, maxResults);
  const dependencyCount = sortedDeps.reduce((sum, e) => sum + e.linkedLinks.length, 0);
  const content = buildContent(shownDeps, orphanedRefs, linksWithoutShipping, targetRatesMap.size, links.length, dependencyCount);
  const total = sortedDeps.length;
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, total, shownDeps.length, 0);

  // 4. Hints
  const enrichmentFailedCount = enrichedLinks.filter(l => l.enrichmentFailed).length;
  const unlinkedRateCount = sortedDeps.filter(e => e.linkedLinks.length === 0).length;
  const hints = buildHints(orphanedRefs.length, unlinkedRateCount, enrichmentFailedCount);

  return { content: trimmed, hints, pagination };
};

void ShippingRateDependencyAuditInput;
