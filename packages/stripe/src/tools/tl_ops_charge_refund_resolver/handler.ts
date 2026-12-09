import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import { buildIncidentContext, infraClientsFromContext, parseParams, toToolResult } from "@hugr-datadog/shared/incident";
import type { StripeClient } from "../../adapter/client.js";
import { StripeReader } from "../../incident/reader.js";
import { runOpsChargeRefundResolver } from "./run.js";
import { OpsChargeRefundResolverInput } from "./schema.js";
import type { OpsChargeRefundResolverParams } from "./schema.js";

/** v1 → v2 parameter mapping (created_after → window_hours, created_before → window_end); `mode` / `limit` are ignored. */
function withLegacyParams(p: OpsChargeRefundResolverParams, nowSec: number): OpsChargeRefundResolverParams {
  const out = { ...p };
  if (p.created_before) out.window_end = p.created_before;
  if (p.created_after) out.window_hours = Math.min(720, Math.max(1 / 60, ((out.window_end ?? nowSec) - p.created_after) / 3600));
  return out;
}

/** stripe_ops_charge_refund_resolver: validates params, builds provider clients (Stripe required; Cloudflare/Datadog optional BYOK headers), runs the analysis. */
export async function opsChargeRefundResolverHandler(
  rawParams: Record<string, unknown>,
  ctx: ToolContext<StripeClient>,
): Promise<ToolResult> {
  const ictx = buildIncidentContext(ctx, { stripe: new StripeReader(ctx.provider), ...infraClientsFromContext(ctx) });
  const params = withLegacyParams(parseParams(OpsChargeRefundResolverInput, rawParams), Math.floor(ictx.now() / 1000));
  return toToolResult(await runOpsChargeRefundResolver(params, ictx));
}
