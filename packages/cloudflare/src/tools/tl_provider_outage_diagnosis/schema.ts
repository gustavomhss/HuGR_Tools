import { z } from "zod";

export const ProviderOutageDiagnosisInput = z.object({
  account_id: z.string().max(1024).describe(
    "Cloudflare account ID scoping all AI Gateway resources for this diagnosis"
  ),
  outage_start: z.string().max(1024).describe(
    "ISO 8601 timestamp marking the start of the suspected provider outage window (e.g. 2024-01-15T14:00:00Z)"
  ),
  gateway_name: z.string().max(256).optional().describe(
    "Name of the specific AI Gateway instance to diagnose; if omitted all gateways in the account are inspected"
  ),
  provider_name: z.string().max(256).optional().describe(
    "Provider identifier to narrow the diagnosis scope (e.g. openai, anthropic, workers-ai); if omitted all providers are analyzed"
  ),
  outage_end: z.string().max(1024).optional().describe(
    "ISO 8601 timestamp marking the end of the outage window for log sampling; defaults to one hour after outage_start"
  ),
  recovery_window_start: z.string().max(1024).optional().describe(
    "ISO 8601 timestamp marking when failover or recovery action was taken; used for post-change log verification"
  ),
}).strict();

export type ProviderOutageDiagnosisParams = z.infer<typeof ProviderOutageDiagnosisInput>;
