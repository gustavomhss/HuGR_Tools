import { z } from "zod";

export const CheckConfigAuditInput = z.object({
  new_project_id: z
    .string().max(1024)
    .describe(
      "The ID or name of the new project being onboarded that needs check configuration aligned to org standards",
    ),
  reference_project_id: z
    .string().max(1024)
    .describe(
      "The ID or name of the reference project that holds the org-standard check configurations to use as a template",
    ),
  team_id: z
    .string().max(1024)
    .optional()
    .describe(
      "Vercel team ID to scope all API requests to a specific team instead of the personal account",
    ),
}).strict();

export type CheckConfigAuditParams = z.infer<typeof CheckConfigAuditInput>;
