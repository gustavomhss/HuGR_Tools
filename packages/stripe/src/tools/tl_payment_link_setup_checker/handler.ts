import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { StripeClient } from "../../adapter/client.js";
import { PaymentLinkSetupCheckerInput } from "./schema.js";
import type {
  PaymentLinkSetupCheckerParams,
  ShippingRateItem,
  PaymentLinkItem,
  TargetPaymentLink,
  ShippingRateExtracted,
  TargetLinkExtracted,
  ShippingRateValidationRow,
  DuplicateCandidateRow,
  ReadinessSummary,
} from "./types.js";
import { formatCSV } from "../../adapter/stripe-output.js";
import { enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/stripe-output.js";
import { noDataError, validateRequiredString} from "../../adapter/stripe-errors.js";

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchShippingRates(
  ctx: ToolContext<StripeClient>,
  params: PaymentLinkSetupCheckerParams,
): Promise<ShippingRateItem[]> {
  const qp: Record<string, string> = {
    "limit": "20",
    "active": String(params.active_only ?? true),
  };
  const resp = await ctx.provider.get<{ data: ShippingRateItem[] }>("/v1/shipping_rates", qp);
  return resp.data;
}

async function fetchPaymentLinks(
  ctx: ToolContext<StripeClient>,
  params: PaymentLinkSetupCheckerParams,
): Promise<PaymentLinkItem[]> {
  const qp: Record<string, string> = {
    "limit": String(params.links_limit ?? 20),
  };
  const resp = await ctx.provider.get<{ data: PaymentLinkItem[] }>("/v1/payment_links", qp);
  return resp.data;
}

async function fetchTargetPaymentLink(
  ctx: ToolContext<StripeClient>,
  params: PaymentLinkSetupCheckerParams,
): Promise<TargetPaymentLink> {
  return ctx.provider.get<TargetPaymentLink>(
    `/v1/payment_links/${params.payment_link_id}`,
    {},
  );
}

// ─── Transform helpers ───────────────────────────────────────────

function extractShippingRates(raw: ShippingRateItem[]): ShippingRateExtracted[] {
  return raw.map((r) => ({
    id: r.id,
    display_name: r.display_name,
    active: r.active,
    amount: r.fixed_amount?.amount ?? 0,
    currency: r.fixed_amount?.currency ?? "",
    tax_behavior: r.tax_behavior,
  }));
}

function extractTargetLink(raw: TargetPaymentLink): TargetLinkExtracted {
  return {
    id: raw.id,
    active: raw.active,
    url: raw.url,
    shippingOptionIds: (raw.shipping_options ?? []).map((o) => o.shipping_rate),
    metadata: raw.metadata ?? {},
    payment_method_types: raw.payment_method_types ?? [],
    after_completion_type: raw.after_completion?.type ?? "unknown",
  };
}

function joinShippingValidation(
  ids: string[],
  catalog: ShippingRateExtracted[],
): ShippingRateValidationRow[] {
  return ids.map((id) => {
    const matched = catalog.find((r) => r.id === id);
    return {
      id,
      display_name: matched?.display_name ?? "UNKNOWN",
      amount: matched?.amount ?? 0,
      currency: matched?.currency ?? "",
      isActive: matched?.active ?? false,
      foundInCatalog: matched !== undefined,
    };
  });
}

function filterDuplicates(
  links: PaymentLinkItem[],
  targetId: string,
): DuplicateCandidateRow[] {
  return links
    .filter((l) => l.id !== targetId && l.active === true)
    .sort((a, b) => a.id.localeCompare(b.id))
    .map((l) => ({ id: l.id, url: l.url, active: l.active }));
}

function computeReadinessSummary(
  validation: ShippingRateValidationRow[],
  duplicates: DuplicateCandidateRow[],
  target: TargetLinkExtracted,
  catalog: ShippingRateExtracted[],
): ReadinessSummary {
  const shipping_rates_ok =
    validation.length === 0 || validation.every((r) => r.foundInCatalog && r.isActive);
  const duplicate_count = duplicates.length;
  const link_active = target.active;
  const overall_ready = shipping_rates_ok && link_active && duplicate_count === 0;
  return {
    shipping_rates_ok,
    duplicate_count,
    link_active,
    overall_ready,
    shipping_rates_total: validation.length,
    catalog_rates_available: catalog.length,
  };
}

// ─── Output builders ─────────────────────────────────────────────

function buildPaymentLinkStatusSection(link: TargetLinkExtracted): string {
  const lines = [
    `ID: ${link.id}`,
    `Active: ${String(link.active)}`,
    `URL: ${link.url}`,
    `After Completion: ${link.after_completion_type}`,
    `Payment Methods: ${link.payment_method_types.join(", ") || "default"}`,
    `Shipping Options Count: ${String(link.shippingOptionIds.length)}`,
  ];
  return `## Payment Link Status\n${lines.join("\n")}`;
}

function buildShippingValidationSection(rows: ShippingRateValidationRow[]): string {
  if (rows.length === 0) {
    return "## Shipping Rate Validation\nNo shipping rates configured on this link.";
  }
  const headers = ["Rate ID", "Display Name", "Amount", "Currency", "Active", "In Catalog"];
  const csvRows: Record<string, string>[] = rows.map((r) => ({
    "Rate ID": r.id,
    "Display Name": r.display_name,
    "Amount": (r.amount / 100).toFixed(2),
    "Currency": r.currency.toUpperCase(),
    "Active": String(r.isActive),
    "In Catalog": String(r.foundInCatalog),
  }));
  return `## Shipping Rate Validation\n${formatCSV(headers, csvRows)}`;
}

function buildShippingCatalogSection(
  rates: ShippingRateExtracted[],
  maxResults: number,
): string {
  if (rates.length === 0) {
    return "## Available Shipping Rates Catalog\nNo shipping rates available in catalog.";
  }
  const shown = rates.slice(0, maxResults);
  const headers = ["Rate ID", "Display Name", "Amount", "Currency", "Tax Behavior"];
  const csvRows: Record<string, string>[] = shown.map((r) => ({
    "Rate ID": r.id,
    "Display Name": r.display_name,
    "Amount": (r.amount / 100).toFixed(2),
    "Currency": r.currency.toUpperCase(),
    "Tax Behavior": r.tax_behavior,
  }));
  return `## Available Shipping Rates Catalog\n${formatCSV(headers, csvRows)}`;
}

function buildDuplicateLinksSection(
  candidates: DuplicateCandidateRow[],
  maxResults: number,
): string {
  if (candidates.length === 0) {
    return "## Duplicate Active Links\nNo other active payment links found.";
  }
  const shown = candidates.slice(0, maxResults);
  const headers = ["Link ID", "URL", "Active"];
  const csvRows: Record<string, string>[] = shown.map((d) => ({
    "Link ID": d.id,
    "URL": d.url,
    "Active": String(d.active),
  }));
  return `## Duplicate Active Links\n${formatCSV(headers, csvRows)}`;
}

function buildReadinessSummarySection(summary: ReadinessSummary): string {
  const lines = [
    `Overall Ready: ${String(summary.overall_ready)}`,
    `Link Active: ${String(summary.link_active)}`,
    `Shipping Rates OK: ${String(summary.shipping_rates_ok)}`,
    `Duplicate Count: ${String(summary.duplicate_count)}`,
    `Shipping Rates on Link: ${String(summary.shipping_rates_total)}`,
    `Catalog Rates Available: ${String(summary.catalog_rates_available)}`,
  ];
  return `## Launch Readiness Summary\n${lines.join("\n")}`;
}

function buildHints(
  linkId: string,
  summary: ReadinessSummary,
  degraded: string[],
): string[] {
  const hints: string[] = [
    "Shipping rate IDs on a payment link must reference active shipping rates in your Stripe catalog (shr_xxx prefix).",
    "Stripe list endpoints paginate via starting_after/ending_before cursors; limit defaults to 10, max 100. This tool fetches up to 20 items by default.",
    "Payment link URL format: https://buy.stripe.com/{token}. The link must be active to accept payments at campaign launch.",
  ];
  if (!summary.link_active) {
    hints.push(
      `Target payment link ${linkId} is currently inactive — activate it in Stripe Dashboard before campaign launch.`,
    );
  }
  if (summary.duplicate_count > 0) {
    hints.push(
      `${String(summary.duplicate_count)} other active payment link(s) found — confirm these are not unintended duplicates before distributing the campaign URL.`,
    );
  }
  if (!summary.shipping_rates_ok && summary.shipping_rates_total > 0) {
    hints.push(
      "One or more shipping rates on this link are inactive or missing from the active catalog — update link configuration before launch.",
    );
  }
  if (summary.shipping_rates_total === 0) {
    hints.push(
      "No shipping rates are configured on this payment link — add shipping options if physical goods are being sold.",
    );
  }
  if (degraded.length > 0) {
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable`);
  }
  return hints;
}

// ─── Handler ─────────────────────────────────────────────────────

export const paymentLinkSetupCheckerHandler = async (rawParams: Record<string, unknown>, ctx: ToolContext<StripeClient>): Promise<ToolResult> => {
  const p = rawParams as Record<string, unknown>;
  validateRequiredString(p, "payment_link_id");
  const params = rawParams as unknown as PaymentLinkSetupCheckerParams;

  // Step 1: Fetch c1, c2, c3 in parallel
  const [r1, r2, r3] = await Promise.allSettled([
    fetchShippingRates(ctx, params),
    fetchPaymentLinks(ctx, params),
    fetchTargetPaymentLink(ctx, params),
  ]);

  // c3 is CRITICAL — propagate error on failure
  if (r3.status === "rejected") throw r3.reason as Error;

  const rawRates = r1.status === "fulfilled" ? r1.value : [];
  const rawLinks = r2.status === "fulfilled" ? r2.value : [];
  const degraded: string[] = [];
  if (r1.status === "rejected") degraded.push("ShippingRate");
  if (r2.status === "rejected") degraded.push("PaymentLink");

  if (!r3.value) throw noDataError("PaymentLink", params.payment_link_id);

  // Step 2: Transform
  const activeShippingRates = extractShippingRates(rawRates);
  const targetLink = extractTargetLink(r3.value);
  const shippingRateValidation = joinShippingValidation(
    targetLink.shippingOptionIds,
    activeShippingRates,
  );
  const duplicateCandidates = filterDuplicates(rawLinks, targetLink.id);
  const readinessSummary = computeReadinessSummary(
    shippingRateValidation,
    duplicateCandidates,
    targetLink,
    activeShippingRates,
  );

  // Step 3: Format output
  const budget = getTokenBudget("concise", ctx.env);
  const maxResults = getMaxResults("concise");

  const contextLine = [
    `Validating payment link ${params.payment_link_id} —`,
    `${String(readinessSummary.catalog_rates_available)} shipping rates in catalog,`,
    `${String(readinessSummary.shipping_rates_total)} configured on link,`,
    `${String(readinessSummary.duplicate_count)} duplicate active link(s) detected`,
  ].join(" ");

  const content = [
    contextLine,
    buildPaymentLinkStatusSection(targetLink),
    buildShippingValidationSection(shippingRateValidation),
    buildShippingCatalogSection(activeShippingRates, maxResults),
    buildDuplicateLinksSection(duplicateCandidates, maxResults),
    buildReadinessSummarySection(readinessSummary),
  ].join("\n\n");

  const totalItems = Math.max(
    shippingRateValidation.length,
    activeShippingRates.length,
    duplicateCandidates.length,
    1,
  );
  const shownItems = Math.min(totalItems, maxResults);

  const { content: trimmed, pagination } = enforceTokenBudget(
    content, budget, totalItems, shownItems, 0,
  );

  // Step 4: Hints
  const hints = buildHints(params.payment_link_id, readinessSummary, degraded);

  return { content: trimmed, hints, pagination };
};

void PaymentLinkSetupCheckerInput;
