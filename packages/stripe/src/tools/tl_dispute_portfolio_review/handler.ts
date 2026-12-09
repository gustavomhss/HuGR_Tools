import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import { buildIncidentContext, infraClientsFromContext, parseParams, toToolResult } from "@hugr-datadog/shared/incident";
import type { StripeClient } from "../../adapter/client.js";
import { StripeReader } from "../../incident/reader.js";
import { runDisputePortfolioReview } from "./run.js";
import { DisputePortfolioReviewInput } from "./schema.js";
import type { DisputePortfolioReviewParams } from "./schema.js";

/** v1 → v2 parameter mapping (created_gte → history_days, created_lte → window_end); `status` / `limit` are ignored. */
function withLegacyParams(p: DisputePortfolioReviewParams, nowSec: number): DisputePortfolioReviewParams {
  const out = { ...p };
  if (p.created_lte) out.window_end = p.created_lte;
  if (p.created_gte) out.history_days = Math.min(730, Math.max(30, Math.ceil(((out.window_end ?? nowSec) - p.created_gte) / 86400)));
  return out;
}

/** stripe_dispute_portfolio_review: validates params, builds provider clients (Stripe required; Cloudflare/Datadog optional BYOK headers), runs the analysis. */
export async function disputePortfolioReviewHandler(
  rawParams: Record<string, unknown>,
  ctx: ToolContext<StripeClient>,
): Promise<ToolResult> {
  const ictx = buildIncidentContext(ctx, { stripe: new StripeReader(ctx.provider), ...infraClientsFromContext(ctx) });
  const params = withLegacyParams(parseParams(DisputePortfolioReviewInput, rawParams), Math.floor(ictx.now() / 1000));
  return toToolResult(await runDisputePortfolioReview(params, ictx));
}
