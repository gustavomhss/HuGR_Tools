import { z } from "zod";

export const WeeklyThreatLandscapeInput = z.object({
  date_range: z
    .string().max(1024)
    .optional()
    .default("7d")
    .describe(
      "Reporting window for the weekly threat landscape (e.g., '7d' for current week, '14d' to extend the lookback window).",
    ),
  location: z
    .array(z.string().max(100))
    .optional()
    .describe(
      "Filter results by ISO 3166-1 alpha-2 country codes (e.g., ['US', 'DE', 'BR']) to scope the report to specific geographic regions.",
    ),
  industry: z
    .array(z.string().max(100))
    .optional()
    .describe(
      "Filter attack data by industry vertical (e.g., ['Financial Services', 'Technology', 'Gaming']) to focus the landscape on specific sectors.",
    ),
  top_limit: z
    .number()
    .optional()
    .default(10)
    .describe(
      "Maximum number of top attacked targets and BGP anomaly events to include in report sections.",
    ),
}).strict();

export type WeeklyThreatLandscapeParams = z.infer<typeof WeeklyThreatLandscapeInput>;
