import { z } from "zod";

export const PageSpeedBaselineInput = z.object({
  zone_id: z.string().max(1024).describe(
    "Zone identifier for speed test availability and RUM configuration lookups",
  ),
  account_id: z.string().max(1024).describe(
    "Account identifier for RUM site listing and URL filter rule coverage analysis",
  ),
  page_url: z.string().max(2048).describe(
    "Target page URL to check for existing speed tests and RUM URL filter rule coverage",
  ),
  regions: z.array(z.string().max(100)).optional().describe(
    "Desired test region codes for baseline speed measurements (e.g. us-central1, europe-west1). Defaults to first 3 available regions for the zone plan if not provided.",
  ),
}).strict();

export type PageSpeedBaselineParams = z.infer<typeof PageSpeedBaselineInput>;
