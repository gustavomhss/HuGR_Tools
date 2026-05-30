import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { StripeClient } from "../../adapter/client.js";
import { EntitlementRolloutVerifierInput } from "./schema.js";
import type { EntitlementRolloutVerifierParams } from "./types.js";
import type {
  ProductData,
  FeatureMeta,
  SubscriptionData,
  ActiveEntitlementData,
  PropagationRow,
  SummaryStats,
} from "./types.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/stripe-output.js";
import { noDataError, validateRequiredString} from "../../adapter/stripe-errors.js";

// ─── Fetch helpers ────────────────────────────────────────────────

async function fetchProducts(
  ctx: ToolContext<StripeClient>,
  params: { limit: number },
): Promise<{ data: ProductData[]; has_more: boolean }> {
  return ctx.provider.get<{ data: ProductData[]; has_more: boolean }>("/v1/products", {
    active: "true",
    limit: String(params.limit ?? 100),
  });
}

async function fetchFeature(
  ctx: ToolContext<StripeClient>,
  params: { feature_id: string },
): Promise<FeatureMeta> {
  return ctx.provider.get<FeatureMeta>(`/v1/entitlements/features/${params.feature_id}`, {});
}

async function fetchSubscriptions(
  ctx: ToolContext<StripeClient>,
  params: { subscription_status: string; limit: number },
): Promise<{ data: SubscriptionData[]; has_more: boolean }> {
  return ctx.provider.get<{ data: SubscriptionData[]; has_more: boolean }>("/v1/subscriptions", {
    status: params.subscription_status ?? "active",
    limit: String(params.limit ?? 100),
  });
}

async function fetchActiveEntitlements(
  ctx: ToolContext<StripeClient>,
  params: { limit: number },
): Promise<{ data: ActiveEntitlementData[]; has_more: boolean }> {
  return ctx.provider.get<{ data: ActiveEntitlementData[]; has_more: boolean }>(
    "/v1/entitlements/active_entitlements",
    { limit: String(params.limit ?? 100) },
  );
}

// ─── Compute helpers ──────────────────────────────────────────────

function computePropagationReport(
  productSubs: SubscriptionData[],
  entitledCustomerIds: Set<string>,
): PropagationRow[] {
  return productSubs.map((sub) => {
    if (entitledCustomerIds.has(sub.customer)) {
      return {
        subscription_id: sub.id,
        customer_id: sub.customer,
        subscription_status: sub.status,
        cancel_at_period_end: sub.cancel_at_period_end,
        propagation_status: "PROPAGATED" as const,
        gap_reason: null,
      };
    }
    let gap_reason: string;
    if (sub.cancel_at_period_end) {
      gap_reason = "SUBSCRIPTION_CANCELING";
    } else if (sub.status !== "active") {
      gap_reason = "SUBSCRIPTION_NOT_ACTIVE";
    } else {
      gap_reason = "ENTITLEMENT_MISSING";
    }
    return {
      subscription_id: sub.id,
      customer_id: sub.customer,
      subscription_status: sub.status,
      cancel_at_period_end: sub.cancel_at_period_end,
      propagation_status: "NOT_PROPAGATED" as const,
      gap_reason,
    };
  });
}

function computeSummaryStats(report: PropagationRow[]): SummaryStats {
  const total_subscriptions = report.length;
  const propagated_count = report.filter((r) => r.propagation_status === "PROPAGATED").length;
  const gap_count = report.filter((r) => r.propagation_status === "NOT_PROPAGATED").length;
  const propagation_rate =
    total_subscriptions > 0
      ? (propagated_count / total_subscriptions * 100).toFixed(1) + "%"
      : "N/A";
  const gap_breakdown = report
    .filter((r) => r.propagation_status === "NOT_PROPAGATED")
    .reduce<Record<string, number>>((acc, r) => {
      const key = r.gap_reason ?? "UNKNOWN";
      acc[key] = (acc[key] ?? 0) + 1;
      return acc;
    }, {});
  return { total_subscriptions, propagated_count, gap_count, propagation_rate, gap_breakdown };
}

// ─── Format helpers ───────────────────────────────────────────────

function formatOutput(
  targetProduct: ProductData,
  featureMeta: FeatureMeta,
  stats: SummaryStats,
  shown: PropagationRow[],
  productId: string,
): string {
  const kvSummary = [
    `Product: ${targetProduct.name} (${targetProduct.id})`,
    `Feature: ${featureMeta.name} (${featureMeta.id})`,
    `Feature Lookup Key: ${featureMeta.lookup_key}`,
    `Feature Active: ${String(featureMeta.active)}`,
  ].join("\n");

  const kvCoverage = [
    `Total Subscriptions: ${String(stats.total_subscriptions)}`,
    `Propagated: ${String(stats.propagated_count)}`,
    `Gaps: ${String(stats.gap_count)}`,
    `Propagation Rate: ${stats.propagation_rate}`,
  ].join("\n");

  const headers = [
    "Customer ID",
    "Subscription ID",
    "Subscription Status",
    "Propagation Status",
    "Gap Reason",
  ];
  const rows: Record<string, string>[] = shown.map((r) => ({
    "Customer ID": r.customer_id,
    "Subscription ID": r.subscription_id,
    "Subscription Status": r.subscription_status,
    "Propagation Status": r.propagation_status,
    "Gap Reason": r.gap_reason ?? "",
  }));

  const contextLine = `Showing entitlement propagation for product ${productId} / feature ${featureMeta.lookup_key}: ${String(stats.propagated_count)}/${String(stats.total_subscriptions)} subscribers entitled (${stats.propagation_rate})`;

  return [
    contextLine,
    "",
    "## Product & Feature Summary",
    kvSummary,
    "",
    "## Propagation Coverage",
    kvCoverage,
    "",
    "## Entitlement Propagation Status",
    formatCSV(headers, rows),
  ].join("\n");
}

function buildHints(
  stats: SummaryStats,
  hasMore: boolean,
  featureMeta: FeatureMeta,
  featureId: string,
): string[] {
  const hints: string[] = [
    "Active entitlements reflect the current state at query time — a gap may self-resolve if the entitlement was recently provisioned.",
    "Subscription matching uses items[].price.product === product_id; subscriptions with multiple items will match if any item belongs to the target product.",
    "The limit parameter applies per API call independently; if any response returns has_more=true, the report covers only a partial dataset.",
  ];
  if (stats.gap_count > 0) {
    hints.push(
      `${String(stats.gap_count)} subscriber(s) are missing the entitlement. Review gap_reason breakdown: ENTITLEMENT_MISSING indicates a provisioning bug requiring engineering escalation.`,
    );
  }
  if (stats.propagation_rate !== "N/A" && parseFloat(stats.propagation_rate) < 90) {
    hints.push(
      `Propagation rate is below 90% (${stats.propagation_rate}). This may indicate a systemic entitlement provisioning failure — escalate to the product growth engineering team.`,
    );
  }
  if (hasMore) {
    hints.push(
      "One or more API responses are paginated (has_more=true). Increase the limit parameter to retrieve a complete coverage view.",
    );
  }
  if (!featureMeta.active) {
    hints.push(
      `Feature ${featureId} is currently inactive — no customers will receive this entitlement until the feature is reactivated in the Entitlement catalog.`,
    );
  }
  return hints;
}

// ─── Handler ──────────────────────────────────────────────────────

export const entitlementRolloutVerifierHandler = async (rawParams: Record<string, unknown>, ctx: ToolContext<StripeClient>): Promise<ToolResult> => {
  const p = rawParams as Record<string, unknown>;
  validateRequiredString(p, "product_id");
  validateRequiredString(p, "feature_id");
  const params = rawParams as unknown as EntitlementRolloutVerifierParams;

  // Step 1: Fetch data (CRITICAL — use Promise.allSettled, fail fast)
  const [r1, r2, r3] = await Promise.allSettled([
    fetchProducts(ctx, params),
    fetchFeature(ctx, params),
    fetchSubscriptions(ctx, params),
  ]);

  if (r1.status === "rejected") throw r1.reason;
  if (r2.status === "rejected") throw r2.reason;
  if (r3.status === "rejected") throw r3.reason;

  const productsResp = r1.value;
  const featureMeta = r2.value;
  const subsResp = r3.value;

  // Step 1b: Fetch active entitlements per subscription customer
  // (active_entitlements endpoint requires a customer parameter)
  const productSubs = subsResp.data.filter((sub) =>
    sub.items.data.some((item) => item.price.product === params.product_id),
  );
  const uniqueCustomerIds = [...new Set(productSubs.map((sub) => sub.customer))];

  const entitlementResults = await Promise.allSettled(
    uniqueCustomerIds.map((customerId) =>
      ctx.provider.get<{ data: ActiveEntitlementData[]; has_more: boolean }>(
        "/v1/entitlements/active_entitlements",
        { customer: customerId, limit: String(params.limit ?? 100) },
      ),
    ),
  );

  const allEntitlements: ActiveEntitlementData[] = [];
  let entitlementsHasMore = false;
  for (const result of entitlementResults) {
    if (result.status === "fulfilled") {
      allEntitlements.push(...result.value.data);
      if (result.value.has_more) entitlementsHasMore = true;
    }
  }
  const entitlementsResp = { data: allEntitlements, has_more: entitlementsHasMore };

  // Step 2: Transform
  // t1: filter product by product_id
  const targetProduct = productsResp.data.find((p) => p.id === params.product_id);
  if (!targetProduct) {
    throw noDataError("Product", `product ${params.product_id} not found in active product catalog`);
  }

  // t3: productSubs already computed above for entitlement fetching

  // t4: filter entitlements by feature lookup_key → Set of customer IDs
  const entitledCustomerIds = new Set(
    entitlementsResp.data
      .filter((e) => e.feature.lookup_key === featureMeta.lookup_key)
      .map((e) => e.customer),
  );

  // t5: left join → propagation report
  const propagationReport = computePropagationReport(productSubs, entitledCustomerIds);

  // t6: aggregate → summary stats
  const stats = computeSummaryStats(propagationReport);

  // Step 3: Format output
  const budget = getTokenBudget("concise", ctx.env);
  const maxResults = getMaxResults("concise");
  const total = propagationReport.length;
  const shown = propagationReport.slice(0, maxResults);

  const content = formatOutput(targetProduct, featureMeta, stats, shown, params.product_id);

  const { content: trimmed, pagination } = enforceTokenBudget(
    content, budget, total, shown.length, 0,
  );

  // Step 4: Hints
  const hasMore = productsResp.has_more || subsResp.has_more || entitlementsResp.has_more;
  const hints = buildHints(stats, hasMore, featureMeta, params.feature_id);

  return { content: trimmed, hints, pagination };
};

void EntitlementRolloutVerifierInput;
