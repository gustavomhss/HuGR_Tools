import { z } from "zod";

export const ResourceSharingAuditInput = z.object({
  account_id: z.string().max(1024).describe(
    "Source account ID that owns the resource shares to audit"
  ),
  organization_id: z.string().max(1024).describe(
    "Organization ID used to verify that all involved accounts are members within organizational boundaries"
  ),
  share_id: z.string().max(1024).optional().describe(
    "Specific share ID to audit recipient access for; if omitted, all shares are inventoried without recipient-level detail"
  ),
  recipient_account_ids: z.array(z.string().max(100)).optional().describe(
    "List of recipient account IDs to filter and validate organizational membership for a targeted audit scope"
  ),
}).strict();

export type ResourceSharingAuditParams = z.infer<typeof ResourceSharingAuditInput>;
