import { z } from "zod";

export const BuildCacheHealthInput = z.object({
  project_id: z
    .string().max(1024)
    .describe("The Vercel project ID or name to investigate for build cache regressions"),
  team_id: z
    .string().max(1024)
    .optional()
    .describe(
      "Vercel team ID or slug to scope the investigation to a specific team account",
    ),
  limit: z
    .number()
    .optional()
    .default(10)
    .describe(
      "Number of recent deployments to analyze for build time regression detection",
    ),
}).strict();

export type BuildCacheHealthParams = z.infer<typeof BuildCacheHealthInput>;
