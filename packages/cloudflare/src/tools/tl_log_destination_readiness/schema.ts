import { z } from "zod";

export const LogDestinationReadinessInput = z.object({
  account_id: z.string().max(1024).describe(
    "Cloudflare account identifier used to scope all logpush and account API queries",
  ),
  dataset_id: z.string().max(1024).describe(
    "Target dataset name for the new log delivery pipeline (e.g., 'http_requests', 'firewall_events')",
  ),
  destination_type: z.string().max(1024).optional().describe(
    "Destination type prefix for conflict checking (e.g., 's3', 'r2', 'gcs', 'azure', 'splunk', 'datadog')",
  ),
}).strict();

export type LogDestinationReadinessParams = z.infer<typeof LogDestinationReadinessInput>;
