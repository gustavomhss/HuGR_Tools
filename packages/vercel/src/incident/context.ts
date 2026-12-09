import type { IncidentContext, CloudflareEdgeClient, DatadogSignalsClient } from "@hugr-datadog/shared/incident";
import type { VercelReader } from "./reader.js";

/** Vercel incident tools: Vercel required; Cloudflare/Datadog optional (degraded when absent). */
export interface VercelToolClients {
  vercel?: VercelReader | undefined;
  cloudflare?: CloudflareEdgeClient | undefined;
  datadog?: DatadogSignalsClient | undefined;
}
export type VercelToolContext = IncidentContext<VercelToolClients>;
