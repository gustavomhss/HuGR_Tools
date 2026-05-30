import { z } from "zod";

export const InstallationProvisionCheckInput = z.object({
  integration_configuration_id: z
    .string().max(1024)
    .describe(
      "The integrationConfigurationId of the marketplace installation to verify before provisioning a new resource",
    ),
  team_id: z
    .string().max(1024)
    .optional()
    .describe(
      "Vercel team ID to scope the installation lookup to a specific team account",
    ),
}).strict();

export type InstallationProvisionCheckParams = z.infer<typeof InstallationProvisionCheckInput>;
