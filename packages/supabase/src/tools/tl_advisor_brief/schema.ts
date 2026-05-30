import { z } from "zod";
import { projectRefSchema } from "../../schemas/common.js";

export const AdvisorBriefInput = z.object({
  project_ref: projectRefSchema.describe(
    "The Supabase project reference ID (alphanumeric short identifier) for which to retrieve advisor findings.",
  ),
  compare_ref: z.string().max(1024).optional().describe(
    "A second Supabase project reference ID to compare advisor findings against, enabling dual-environment diff mode for pre-release audits.",
  ),
}).strict();

export type AdvisorBriefParams = z.infer<typeof AdvisorBriefInput>;
