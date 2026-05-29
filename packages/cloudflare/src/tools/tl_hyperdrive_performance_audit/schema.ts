import { z } from "zod";

export const HyperdrivePerformanceAuditInput = z.object({
  hyperdrive_id: z.string().describe(
    "The ID of the underperforming Hyperdrive configuration to audit"
  ),
  account_id: z.string().optional().describe(
    "Cloudflare account ID; auto-resolved from environment if not provided"
  ),
  d1_database_id: z.string().optional().describe(
    "D1 database UUID to use as latency baseline for similar query patterns comparison"
  ),
}).strict();

export type HyperdrivePerformanceAuditParams = z.infer<typeof HyperdrivePerformanceAuditInput>;
