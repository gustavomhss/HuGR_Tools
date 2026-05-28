import { z } from "zod";

export const AdvisorBriefInput = z.object({
  project_ref: z.string().describe(
    "The Supabase project reference ID (alphanumeric short identifier) for which to retrieve advisor findings.",
  ),
  compare_ref: z.string().optional().describe(
    "A second Supabase project reference ID to compare advisor findings against, enabling dual-environment diff mode for pre-release audits.",
  ),
});

export type AdvisorBriefParams = z.infer<typeof AdvisorBriefInput>;
