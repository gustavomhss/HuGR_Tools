import { z } from "zod";

export const TeamMigrationVerifierInput = z.object({
  organization_slug: z.string().max(1024).describe("Slug of the Sentry organization containing the team being migrated"),
  source_team_slug: z.string().max(1024).describe("Slug of the source team being split or re-organized into new teams"),
  new_team_slugs: z.array(z.string().max(100)).describe("Array of planned or actual new team slugs that the source team members will be distributed into (e.g. ['platform-infra', 'platform-sdk'])"),
  migration_mapping: z
    .array(z.object({ email: z.string().max(100), target_team_slug: z.string().max(256) }))
    .nullable()
    .optional()
    .describe("Array of objects mapping each source team member email to their target new team slug for pre-flight cross-validation (e.g. [{\"email\": \"dev@co.com\", \"target_team_slug\": \"platform-infra\"}])"),
  mode: z
    .string().max(256)
    .optional()
    .default("preflight")
    .describe("Execution mode: 'preflight' runs source team baseline and conflict check only (c1–c3); 'verify' additionally runs post-migration count validation and decommission check (c4, c5). Defaults to 'preflight'."),
}).strict();

export type TeamMigrationVerifierParams = z.infer<typeof TeamMigrationVerifierInput>;
