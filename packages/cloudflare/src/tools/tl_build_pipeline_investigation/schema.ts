import { z } from "zod";

export const BuildPipelineInvestigationInput = z.object({
  account_id: z.string().describe(
    "Cloudflare account ID that owns the Pages project being investigated",
  ),
  project_name: z.string().describe(
    "Name of the Cloudflare Pages project whose build pipeline is failing",
  ),
  build_count: z.number().optional().default(5).describe(
    "Number of recent builds to analyze for pattern detection. Minimum 2 recommended for pattern comparison.",
  ),
  environment: z.string().optional().default("production").describe(
    "Deployment environment to scope the investigation: 'production' or 'preview'",
  ),
}).strict();

export type BuildPipelineInvestigationParams = z.infer<typeof BuildPipelineInvestigationInput>;
