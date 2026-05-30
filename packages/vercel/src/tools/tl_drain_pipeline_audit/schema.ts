import { z } from "zod";

export const DrainPipelineAuditInput = z.object({
  team_id: z
    .string().max(1024)
    .describe(
      "The Vercel team ID to scope the drain audit. All drain types will be enumerated for this team.",
    ),
  stale_days_threshold: z
    .number()
    .optional()
    .default(90)
    .describe(
      "Number of days since creation to consider a drain stale and flag it for removal review.",
    ),
  limit: z
    .number()
    .optional()
    .default(100)
    .describe(
      "Maximum number of drains to retrieve per list request for pagination control.",
    ),
}).strict();

export type DrainPipelineAuditParams = z.infer<typeof DrainPipelineAuditInput>;
