import { z } from "zod";

export const SiteOnboardingAssessmentInput = z.object({
  account_id: z.string().describe(
    "Cloudflare account ID scoping all API requests for site inventory collection",
  ),
  target_location: z.string().describe(
    "Target location or facility identifier for the new site (e.g. 'Singapore', 'NYC-EQX2') used to filter interconnect results to the target facility",
  ),
  site_name_filter: z.string().optional().describe(
    "Optional substring to filter existing sites by name for narrower template selection (case-insensitive match applied in transformation)",
  ),
}).strict();

export type SiteOnboardingAssessmentParams = z.infer<typeof SiteOnboardingAssessmentInput>;
