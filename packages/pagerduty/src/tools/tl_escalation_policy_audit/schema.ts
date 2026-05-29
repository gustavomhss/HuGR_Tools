import { z } from "zod";

export const EscalationPolicyAuditInput = z.object({
  stale_policy_id: z.string().describe(
    "The ID of the escalation policy being decommissioned after an org-reorg. Used as the audit anchor to find all services still assigned to it.",
  ),
  team_id: z.string().optional().describe(
    "Override the team context for service filtering. If omitted, the tool derives the team from the stale policy's teams[0].id.",
  ),
  query: z.string().optional().describe(
    "Filter services by name substring to narrow the audit scope.",
  ),
}).strict();

export type EscalationPolicyAuditParams = z.infer<typeof EscalationPolicyAuditInput>;
