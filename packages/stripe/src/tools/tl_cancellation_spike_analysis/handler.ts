import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import { buildIncidentContext, infraClientsFromContext, parseParams, toToolResult } from "@hugr-datadog/shared/incident";
import type { StripeClient } from "../../adapter/client.js";
import { StripeReader } from "../../incident/reader.js";
import { runCancellationSpikeAnalysis } from "./run.js";
import { CancellationSpikeAnalysisInput } from "./schema.js";
import type { CancellationSpikeAnalysisParams } from "./schema.js";

/** v1 → v2 parameter mapping (window_start / plan_id); `limit` is ignored. */
function withLegacyParams(p: CancellationSpikeAnalysisParams, nowSec: number): CancellationSpikeAnalysisParams {
  const out = { ...p };
  if (p.window_start !== undefined) {
    const end = p.window_end ?? nowSec;
    out.window_hours = Math.min(720, Math.max(1 / 60, (end - p.window_start) / 3600));
  }
  if (p.plan_id && !p.plan_price_ids) out.plan_price_ids = [p.plan_id];
  return out;
}

/** stripe_cancellation_spike_analysis: validates params, builds provider clients (Stripe required; Cloudflare/Datadog optional BYOK headers), runs the analysis. */
export async function cancellationSpikeAnalysisHandler(
  rawParams: Record<string, unknown>,
  ctx: ToolContext<StripeClient>,
): Promise<ToolResult> {
  const ictx = buildIncidentContext(ctx, { stripe: new StripeReader(ctx.provider), ...infraClientsFromContext(ctx) });
  const params = withLegacyParams(parseParams(CancellationSpikeAnalysisInput, rawParams), Math.floor(ictx.now() / 1000));
  return toToolResult(await runCancellationSpikeAnalysis(params, ictx));
}
