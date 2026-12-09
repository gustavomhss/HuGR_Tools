import { z } from "zod";
import { ddFields, windowFields } from "../../incident/inputs.js";

export const WebhookDeliveryLagVsEdgeInput = z
  .object({
    ...windowFields,
    ...ddFields,
    window_hours: z.number().positive().max(720).default(24).describe("Window of events to inspect. Default 24h (Stripe retries for up to 3 days)."),
    bucket_minutes: z.number().int().min(1).max(1440).default(5).describe("Bucket size. Default 5."),
    endpoint_id: z.string().max(255).optional().describe("Focus on one webhook endpoint (we_...). Default: all endpoints."),
    cf_zone_tag: z.string().min(8).max(64).optional().describe("Cloudflare zone fronting the webhook receiver. Omit => edge join skipped (degraded)."),
    cf_paths: z.array(z.string().max(256)).max(20).optional().describe("Override webhook paths at the edge. Default: derived from endpoint URLs."),
    edge_min_error_rate: z.number().min(0).max(1).default(0.05).describe("Min error rate for an edge bucket to be anomalous. Default 0.05."),
    edge_min_errors: z.number().int().min(1).default(3).describe("Min error count for an edge bucket to be anomalous. Default 3."),
    receiver_timeout_ms: z.number().int().min(100).default(10_000).describe("Origin time above which Stripe treats a delivery as timed out. Default 10000."),
    retry_horizon_hours: z.number().positive().default(72).describe("Stripe stops retrying after this (live mode ≈ 3 days). Default 72."),
    expiring_within_hours: z.number().positive().default(12).describe("Flag pending events that will exhaust retries within this many hours. Default 12."),
    pending_grace_minutes: z.number().positive().default(5).describe("Pending younger than this is normal in-flight delivery. Default 5."),
    // Deprecated v1 (stripe_webhook_health_investigation) parameters (still accepted; mapped in handler.ts).
    webhook_endpoint_id: z.string().max(1024).optional().describe("DEPRECATED (v1): same as endpoint_id."),
    account_id: z.string().max(1024).optional().describe("DEPRECATED (v1): ignored — connected-account audits are not supported by this tool."),
    time_range_hours: z.number().positive().max(720).optional().describe("DEPRECATED (v1): same as window_hours."),
    event_limit: z.number().optional().describe("DEPRECATED (v1): ignored — the tool pages Stripe itself (max_pages)."),
  })
  .strict();

export type WebhookDeliveryLagVsEdgeParams = z.infer<typeof WebhookDeliveryLagVsEdgeInput>;
