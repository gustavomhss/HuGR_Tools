import { z } from "zod";

export const AccessGroupRestructureAuditInput = z.object({
  source_group_id: z
    .string().max(1024)
    .describe(
      "The ID or name of the access group being deprecated or restructured during the squad reorg",
    ),
  target_group_id: z
    .string().max(1024)
    .describe(
      "The ID or name of the new access group that will receive migrated members and projects",
    ),
  team_id: z
    .string().max(1024)
    .describe(
      "The Vercel team ID to scope all access group, project, and member API calls",
    ),
  limit: z
    .number()
    .optional()
    .default(100)
    .describe(
      "Maximum number of access groups to retrieve in the initial inventory listing call",
    ),
}).strict();

export type AccessGroupRestructureAuditParams = z.infer<
  typeof AccessGroupRestructureAuditInput
>;
