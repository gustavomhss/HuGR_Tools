import { z } from "zod";

export const AiGovernanceAuditInput = z.object({
  account_id: z.string().max(1024).describe(
    "Cloudflare account ID owning the MCP portals and AI agent access configurations to audit",
  ),
  portal_ids: z.array(z.string().max(100)).nullable().optional().describe(
    "Specific MCP portal IDs to scope the audit. If omitted, all portals in the account are audited.",
  ),
  approved_server_ids: z
    .array(
      z.object({
        portal_id: z.string().max(1024),
        server_ids: z.array(z.string().max(100)),
      }),
    )
    .nullable()
    .optional()
    .describe(
      "Approved MCP server IDs per portal used as baseline for drift detection. Format: [{portal_id: string, server_ids: string[]}]. When provided, enables configuration drift analysis.",
    ),
  since: z.string().max(1024).nullable().optional().describe(
    "ISO8601 start timestamp for audit log trace window. Required when audit_mode is true to enable change attribution timeline.",
  ),
  audit_mode: z.boolean().optional().default(false).describe(
    "When true, fetches account audit logs to trace unauthorized MCP configuration changes and produce an attribution timeline.",
  ),
}).strict();

export type AiGovernanceAuditParams = z.infer<typeof AiGovernanceAuditInput>;
