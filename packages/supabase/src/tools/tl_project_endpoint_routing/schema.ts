import { z } from "zod";
import { projectRefSchema } from "../../schemas/common.js";

export const ProjectEndpointRoutingInput = z.object({
  project_ref: projectRefSchema.describe(
    "The Supabase project reference identifier (e.g. abcdefghijkl) used to scope endpoint routing queries to a specific project",
  ),
  mode: z
    .enum(["investigation", "audit"])
    .optional()
    .default("investigation")
    .describe(
      "Execution mode: 'investigation' for single-project routing deep-dive, or 'audit' for fleet-wide endpoint routing scan across all accessible projects",
    ),
}).strict();

export type ProjectEndpointRoutingParams = z.infer<typeof ProjectEndpointRoutingInput>;
