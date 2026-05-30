import { z } from "zod";

export const AccessPermissionsAuditInput = z.object({
  team_id: z.string().max(1024).describe(
    "The Vercel team ID (e.g. team_xxxx) that owns the access groups being audited. Scopes all API calls to this organization.",
  ),
  mode: z.enum(["quarterly_audit", "ghost_sweep"]).optional().default("quarterly_audit").describe(
    "Audit mode selector. Use 'quarterly_audit' to generate a SOC 2 evidence table of all access groups and their members. Use 'ghost_sweep' to detect members present in access groups who are no longer active team members.",
  ),
  access_group_id: z.string().max(1024).optional().describe(
    "Specific access group ID or name to audit. If omitted, all access groups in the team are audited. Useful for targeted single-group review.",
  ),
  cursor: z.string().optional().describe(
    "Pagination cursor — opaque token from a prior truncated response's pagination.nextCursor",
  ),
}).strict();

export type AccessPermissionsAuditParams = z.infer<typeof AccessPermissionsAuditInput>;
