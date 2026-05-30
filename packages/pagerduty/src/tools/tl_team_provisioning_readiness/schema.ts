import { z } from "zod";

export const TeamProvisioningReadinessInput = z.object({
  team_name: z
    .string().max(256)
    .describe(
      "Name for the new team being provisioned, used to detect naming conflicts with existing teams",
    ),
  user_ids: z
    .array(z.string().max(100))
    .describe(
      "List of PagerDuty user IDs to include as members of the new team, validated for existence and license assignment",
    ),
  tag_ids: z
    .array(z.string().max(100))
    .optional()
    .default([])
    .describe(
      "List of PagerDuty tag IDs to associate with the new team, validated for existence before provisioning",
    ),
}).strict();

export type TeamProvisioningReadinessParams = z.infer<typeof TeamProvisioningReadinessInput>;
