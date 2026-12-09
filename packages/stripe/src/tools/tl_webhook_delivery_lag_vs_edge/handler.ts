import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import { buildIncidentContext, infraClientsFromContext, parseParams, toToolResult } from "@hugr-datadog/shared/incident";
import type { StripeClient } from "../../adapter/client.js";
import { StripeReader } from "../../incident/reader.js";
import { runWebhookDeliveryLagVsEdge } from "./run.js";
import { WebhookDeliveryLagVsEdgeInput } from "./schema.js";
import type { WebhookDeliveryLagVsEdgeParams } from "./schema.js";

/** v1 (stripe_webhook_health_investigation) → v2 parameter mapping; `account_id` / `event_limit` are ignored. */
function withLegacyParams(p: WebhookDeliveryLagVsEdgeParams, _nowSec: number): WebhookDeliveryLagVsEdgeParams {
  const out = { ...p };
  if (p.webhook_endpoint_id && !p.endpoint_id) out.endpoint_id = p.webhook_endpoint_id;
  if (p.time_range_hours) out.window_hours = p.time_range_hours;
  return out;
}

/** stripe_webhook_delivery_lag_vs_edge: validates params, builds provider clients (Stripe required; Cloudflare/Datadog optional BYOK headers), runs the analysis. */
export async function webhookDeliveryLagVsEdgeHandler(
  rawParams: Record<string, unknown>,
  ctx: ToolContext<StripeClient>,
): Promise<ToolResult> {
  const ictx = buildIncidentContext(ctx, { stripe: new StripeReader(ctx.provider), ...infraClientsFromContext(ctx) });
  const params = withLegacyParams(parseParams(WebhookDeliveryLagVsEdgeInput, rawParams), Math.floor(ictx.now() / 1000));
  return toToolResult(await runWebhookDeliveryLagVsEdge(params, ictx));
}
