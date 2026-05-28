// Auto-generated meta (or humanized name fallback).
// One file per tool — feeds ToolModule.name + .description.

export const meta = {
  name: "stripe_webhook_health_investigation" as const,
  description: `ADAPTIVE tool for webhook delivery failure investigation. Audits registered webhook endpoint configuration, inspects recent event delivery status via per-event GET_ONE inspection loop, and computes blast radius for pending deliveries. Supports two modes: targeted delivery failure triage (by endpoint ID on the platform account) and connected account webhook audit (by account ID + endpoint ID). Addresses the absence of a bulk delivery_status filter in the Stripe Events API by client-side inspection of pending_webhooks per event.`,
};
