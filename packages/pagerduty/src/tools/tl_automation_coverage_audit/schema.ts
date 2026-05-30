import { z } from "zod";

export const AutomationCoverageAuditInput = z.object({
  mode: z
    .string().max(256)
    .describe(
      "Audit mode: 'routing_coverage' maps services to Ruleset and EventOrchestration ownership by team; 'workflow_gap' identifies services with no incident workflow trigger associations.",
    ),
  team_id: z
    .string().max(1024)
    .optional()
    .describe(
      "Restrict analysis to services and rulesets owned by this team ID. If omitted, all teams are included in the audit.",
    ),
  limit: z
    .number()
    .optional()
    .default(100)
    .describe(
      "Maximum number of services to return per page when listing services. Applies to the /services API call.",
    ),
}).strict();

export type AutomationCoverageAuditParams = z.infer<typeof AutomationCoverageAuditInput>;
