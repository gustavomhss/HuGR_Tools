import { z } from "zod";

export const ScimProvisioningHealthInput = z.object({
  organization_slug: z.string().max(1024).describe("The organization slug or ID to audit for SCIM provisioning health."),
  target_email: z.string().max(320).optional().describe("Filter audit to a specific user email address to investigate a single user's provisioning state."),
  team_slug: z.string().max(1024).optional().describe("Team slug to check for group membership drift between the SCIM group and the native Sentry team."),
}).strict();

export type ScimProvisioningHealthParams = z.infer<typeof ScimProvisioningHealthInput>;
