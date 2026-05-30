import { z } from "zod";

export const GatewayOperationsAuditInput = z.object({
  account_id: z.string().max(1024).describe(
    "Cloudflare Account ID that owns the AI Gateway instances to be audited",
  ),
  mode: z.enum(["cost", "quality"]).describe(
    "Investigation mode: 'cost' for cost spike analysis or 'quality' for evaluation quality review",
  ),
  gateway_id: z.string().max(1024).optional().describe(
    "Specific AI Gateway ID to investigate; if omitted the tool enumerates all gateways and selects the first result",
  ),
  from: z.string().max(1024).optional().describe(
    "Start timestamp for log and evaluation queries in ISO 8601 format (e.g. 2026-03-16T00:00:00Z)",
  ),
  to: z.string().max(1024).optional().describe(
    "End timestamp for log and evaluation queries in ISO 8601 format (e.g. 2026-03-17T00:00:00Z)",
  ),
  log_limit: z.number().default(100).describe(
    "Maximum number of gateway log entries to retrieve per gateway for cost analysis",
  ),
}).strict();

export type GatewayOperationsAuditParams = z.infer<typeof GatewayOperationsAuditInput>;
