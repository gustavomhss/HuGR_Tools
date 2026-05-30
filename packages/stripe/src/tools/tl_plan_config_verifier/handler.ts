import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { StripeClient } from "../../adapter/client.js";
import { PlanConfigVerifierInput } from "./schema.js";
import type {
  PlanConfigVerifierParams,
  ProductResponse,
  ProductFeaturesResponse,
  PriceResponse,
  EntitlementFeaturesResponse,
  ProductStatus,
  ProductFeature,
  PriceDetails,
  ReadinessVerdict,
} from "./types.js";
import { formatCSV } from "../../adapter/stripe-output.js";
import { enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/stripe-output.js";
import { noDataError, validateRequiredString} from "../../adapter/stripe-errors.js";

// ─── Fetch helpers ────────────────────────────────────────────────

async function fetchProduct(
  ctx: ToolContext<StripeClient>,
  params: PlanConfigVerifierParams,
): Promise<ProductResponse> {
  return ctx.provider.get<ProductResponse>(`/v1/products/${params.product_id}`, {});
}

async function fetchProductFeatures(
  ctx: ToolContext<StripeClient>,
  params: PlanConfigVerifierParams,
): Promise<ProductFeaturesResponse> {
  const qp: Record<string, string> = { limit: String(params.limit ?? 100) };
  return ctx.provider.get<ProductFeaturesResponse>(
    `/v1/products/${params.product_id}/features`,
    qp,
  );
}

async function fetchPrice(
  ctx: ToolContext<StripeClient>,
  params: PlanConfigVerifierParams,
): Promise<PriceResponse> {
  return ctx.provider.get<PriceResponse>(`/v1/prices/${params.price_id}`, {});
}

async function fetchEntitlementFeatures(
  ctx: ToolContext<StripeClient>,
  params: PlanConfigVerifierParams,
): Promise<EntitlementFeaturesResponse> {
  const qp: Record<string, string> = { limit: String(params.limit ?? 100) };
  return ctx.provider.get<EntitlementFeaturesResponse>("/v1/entitlements/features", qp);
}

// ─── Transform helpers ────────────────────────────────────────────

function extractProductStatus(product: ProductResponse): ProductStatus {
  return {
    id: product.id,
    name: product.name,
    active: product.active,
    status: product.active ? "active" : "inactive",
    description: product.description,
    created: product.created,
  };
}

function extractProductFeatures(resp: ProductFeaturesResponse): ProductFeature[] {
  return (resp.data ?? []).map((item) => ({
    product_feature_id: item.id,
    feature_id: item.entitlement_feature.id,
    feature_name: item.entitlement_feature.name,
    lookup_key: item.entitlement_feature.lookup_key,
    feature_active: item.entitlement_feature.active,
  }));
}

function computePriceDetails(price: PriceResponse, productId: string): PriceDetails {
  const displayAmount =
    price.unit_amount !== null && price.unit_amount !== undefined
      ? `${(price.unit_amount / 100).toFixed(2)} ${price.currency.toUpperCase()}`
      : "variable";
  const billingInterval =
    price.recurring !== null && price.recurring !== undefined
      ? `${price.recurring.interval_count} ${price.recurring.interval}(s)`
      : "one-time";
  return {
    id: price.id,
    active: price.active,
    currency: price.currency,
    unit_amount: price.unit_amount,
    display_amount: displayAmount,
    type: price.type,
    billing_interval: billingInterval,
    billing_scheme: price.billing_scheme,
    product: price.product,
    product_match: price.product === productId,
  };
}

function computeReadinessVerdict(
  productStatus: ProductStatus,
  productFeatures: ProductFeature[],
  priceDetails: PriceDetails,
  params: PlanConfigVerifierParams,
): ReadinessVerdict {
  const issues: string[] = [];
  if (!productStatus.active) issues.push("Product is inactive");
  if (!priceDetails.active) issues.push("Price is inactive");
  if (!priceDetails.product_match) {
    issues.push(
      `Price ${params.price_id} is not linked to product ${params.product_id} (price.product=${priceDetails.product})`,
    );
  }
  if (productFeatures.length === 0) issues.push("No entitlement features attached to product");
  if (params.expected_feature_lookup_keys != null && params.expected_feature_lookup_keys.length > 0) {
    const attachedKeys = productFeatures.map((f) => f.lookup_key);
    for (const key of params.expected_feature_lookup_keys) {
      if (!attachedKeys.includes(key)) issues.push(`Missing expected feature: ${key}`);
    }
  }
  let status: "READY" | "MISCONFIGURED" | "INCOMPLETE";
  if (issues.length === 0) {
    status = "READY";
  } else if (!productStatus.active || !priceDetails.active || !priceDetails.product_match) {
    status = "MISCONFIGURED";
  } else {
    status = "INCOMPLETE";
  }
  return { status, issues, product_feature_count: productFeatures.length, price_product_match: priceDetails.product_match };
}

// ─── Output builders ──────────────────────────────────────────────

function buildVerdictSection(verdict: ReadinessVerdict): string {
  const issueText = verdict.issues.length === 0 ? "None" : verdict.issues.join("; ");
  return [
    "## Readiness Verdict",
    `Status: ${verdict.status}`,
    `Issues: ${issueText}`,
    `Feature Count: ${verdict.product_feature_count}`,
    `Price-Product Match: ${verdict.price_product_match ? "yes" : "no"}`,
  ].join("\n");
}

function buildProductSection(product: ProductStatus): string {
  return [
    "## Product Details",
    `ID: ${product.id}`,
    `Name: ${product.name}`,
    `Active: ${product.active ? "yes" : "no"}`,
    `Status: ${product.status}`,
    `Description: ${product.description ?? "—"}`,
  ].join("\n");
}

function buildPriceRows(p: PriceDetails): Record<string, string>[] {
  return [
    { "Field": "ID", "Value": p.id, "Status": "" },
    { "Field": "Active", "Value": p.active ? "yes" : "no", "Status": p.active ? "OK" : "FAIL" },
    { "Field": "Amount", "Value": p.display_amount, "Status": "" },
    { "Field": "Type", "Value": p.type, "Status": "" },
    { "Field": "Billing Interval", "Value": p.billing_interval, "Status": "" },
    { "Field": "Billing Scheme", "Value": p.billing_scheme, "Status": "" },
    { "Field": "Product Link", "Value": p.product, "Status": p.product_match ? "OK" : "FAIL" },
  ];
}

function buildHints(
  verdict: ReadinessVerdict,
  productFeatures: ProductFeature[],
  priceDetails: PriceDetails,
  params: PlanConfigVerifierParams,
  degraded: string[],
): string[] {
  const hints: string[] = [
    "Price unit_amount is in the smallest currency unit (cents for USD). The tool converts it to a decimal string for display.",
    "A price must reference the correct product_id. A mismatch means the price was created for a different product and cannot be used for this plan.",
    "Entitlement features require a lookup_key for application-level access enforcement. Features without lookup_keys may not gate access correctly.",
    "The complementary tool tl_entitlement_rollout_verifier checks customer-level entitlement propagation after launch — run it post-launch to confirm customers received their entitlements.",
  ];
  if (verdict.status === "READY") {
    hints.push("All catalog checks passed. Product, price, and entitlement features are correctly configured for launch.");
  }
  if (verdict.issues.length > 0) {
    hints.push(`${verdict.issues.length} blocking issue(s) found. Resolve all issues before proceeding with the plan launch.`);
  }
  if (productFeatures.length === 0) {
    hints.push(`No entitlement features attached to this product. Attach features via POST /v1/products/${params.product_id}/features before launch.`);
  }
  if (!priceDetails.product_match) {
    hints.push(`Price ${params.price_id} belongs to a different product. Verify the price ID or create a new price with product=${params.product_id}.`);
  }
  if (priceDetails.type === "one_time") {
    hints.push("This price is configured as one-time (non-recurring). If a subscription plan is intended, verify the correct recurring price ID was provided.");
  }
  if (degraded.length > 0) {
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable`);
  }
  return hints;
}

// ─── Handler ─────────────────────────────────────────────────────

export const planConfigVerifierHandler = async (rawParams: Record<string, unknown>, ctx: ToolContext<StripeClient>): Promise<ToolResult> => {
  const p = rawParams as Record<string, unknown>;
  validateRequiredString(p, "product_id");
  validateRequiredString(p, "price_id");
  const params = rawParams as unknown as PlanConfigVerifierParams;

  // Step 1: Fetch — c1 and c3 are CRITICAL, c2 and c4 are ENRICHMENT
  const [r1, r2, r3, r4] = await Promise.allSettled([
    fetchProduct(ctx, params),
    fetchProductFeatures(ctx, params),
    fetchPrice(ctx, params),
    fetchEntitlementFeatures(ctx, params),
  ]);

  if (r1.status === "rejected") throw r1.reason as Error;
  if (r3.status === "rejected") throw r3.reason as Error;

  const product = r1.value;
  const price = r3.value;

  if (!product) throw noDataError("Product", `product_id=${params.product_id}`);

  const degraded: string[] = [];
  const productFeaturesResp = r2.status === "fulfilled"
    ? r2.value
    : { data: [], has_more: false };
  const entitlementFeaturesResp = r4.status === "fulfilled"
    ? r4.value
    : { data: [], has_more: false };
  if (r2.status === "rejected") degraded.push("ProductFeatures");
  if (r4.status === "rejected") degraded.push("EntitlementFeatures");

  // Step 2: Transform
  const productStatus = extractProductStatus(product);
  const productFeatures = extractProductFeatures(productFeaturesResp);
  const priceDetails = computePriceDetails(price, params.product_id);

  // t4: filter entitlement catalog by keys attached to product
  const productFeatureKeys = new Set(productFeatures.map((f) => f.lookup_key));
  const _entitlementCatalog = (entitlementFeaturesResp.data ?? [])
    .filter((item) => productFeatureKeys.has(item.lookup_key))
    .map((item) => ({
      lookup_key: item.lookup_key,
      catalog_id: item.id,
      catalog_name: item.name,
      catalog_active: item.active,
    }));

  const verdict = computeReadinessVerdict(productStatus, productFeatures, priceDetails, params);

  // Step 3: Format output
  const budget = getTokenBudget("concise", ctx.env);
  const maxResults = getMaxResults("concise");
  const featureShown = productFeatures.slice(0, maxResults);

  const priceHeaders = ["Field", "Value", "Status"];
  const priceRows = buildPriceRows(priceDetails);
  const featureHeaders = ["Feature Name", "Lookup Key", "Active"];
  const featureRows: Record<string, string>[] = featureShown.map((f) => ({
    "Feature Name": f.feature_name,
    "Lookup Key": f.lookup_key,
    "Active": String(f.feature_active),
  }));

  const contextLine = `Plan config check: product ${params.product_id}, price ${params.price_id} — verdict: ${verdict.status}`;
  const content = [
    contextLine,
    buildVerdictSection(verdict),
    buildProductSection(productStatus),
    `## Price Configuration\n${formatCSV(priceHeaders, priceRows)}`,
    `## Attached Features\n${formatCSV(featureHeaders, featureRows)}`,
  ].join("\n\n");

  const { content: trimmed, pagination } = enforceTokenBudget(
    content, budget, productFeatures.length, featureShown.length, 0,
  );

  // Step 4: Hints
  const hints = buildHints(verdict, productFeatures, priceDetails, params, degraded);

  return { content: trimmed, hints, pagination };
};

void PlanConfigVerifierInput;
