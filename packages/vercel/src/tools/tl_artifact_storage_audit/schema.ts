import { z } from "zod";

export const ArtifactStorageAuditInput = z.object({
  team_id: z
    .string()
    .describe("The Vercel team ID to scope the artifact storage cost audit"),
  artifact_hashes: z
    .array(z.string())
    .describe(
      "One or more artifact content hashes to sample for size and cost analysis. Required because no Artifact LIST endpoint exists in the Vercel API.",
    ),
  slug: z
    .string()
    .nullable()
    .optional()
    .default(null)
    .describe(
      "Team slug as an alternative identifier to team_id for team resolution and scoping",
    ),
}).strict();

export type ArtifactStorageAuditParams = z.infer<typeof ArtifactStorageAuditInput>;
