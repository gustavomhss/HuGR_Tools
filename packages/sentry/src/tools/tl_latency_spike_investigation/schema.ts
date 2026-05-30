import { z } from "zod";

export const LatencySpikeInvestigationInput = z.object({
  organization_slug: z
    .string().max(1024)
    .describe(
      "The organization slug or ID identifying the Sentry organization to query for the spike investigation",
    ),
  dashboard_id: z
    .string().max(1024)
    .describe(
      "The numeric ID of the dashboard containing the latency or error-rate spike widgets to investigate",
    ),
  query_keywords: z
    .string().max(1024)
    .optional()
    .describe(
      "Keyword string to filter saved Discover queries by name, narrowing results to latency or error-rate investigations",
    ),
  environment: z
    .string().max(256)
    .optional()
    .describe(
      "Deployment environment name such as production or staging used to contextualize the spike investigation scope",
    ),
}).strict();

export type LatencySpikeInvestigationParams = z.infer<typeof LatencySpikeInvestigationInput>;
