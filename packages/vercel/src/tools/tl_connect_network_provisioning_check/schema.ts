import { z } from "zod";

export const ConnectNetworkProvisioningCheckInput = z.object({
  network_name: z
    .string().max(256)
    .describe(
      "The name of the Connect network being provisioned. Used for duplicate name collision detection across the team's existing networks.",
    ),
  network_id: z
    .string().max(1024)
    .optional()
    .describe(
      "The ID of the newly provisioned network. If provided, used directly for GET_ONE lookup; if omitted, resolved by matching network_name in the list response.",
    ),
  team_id: z
    .string().max(1024)
    .optional()
    .describe(
      "Vercel team ID to scope all API requests. If omitted, the authenticated personal account is used.",
    ),
  expected_project_ids: z
    .array(z.string().max(100))
    .optional()
    .describe(
      "Array of project IDs expected to be linked to this network post-provisioning. Used to verify project scoping completeness. If omitted, scoping verification is skipped.",
    ),
}).strict();

export type ConnectNetworkProvisioningCheckParams = z.infer<
  typeof ConnectNetworkProvisioningCheckInput
>;
