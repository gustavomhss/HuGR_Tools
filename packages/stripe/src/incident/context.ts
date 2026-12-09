import type { IncidentContext, CloudflareEdgeClient, DatadogSignalsClient } from "@hugr-datadog/shared/incident";
import type { StripeReader } from "./reader.js";

/** Stripe incident tools: Stripe required; Cloudflare/Datadog optional (degraded when absent). */
export interface StripeToolClients {
  stripe?: StripeReader | undefined;
  cloudflare?: CloudflareEdgeClient | undefined;
  datadog?: DatadogSignalsClient | undefined;
}
export type StripeToolContext = IncidentContext<StripeToolClients>;
