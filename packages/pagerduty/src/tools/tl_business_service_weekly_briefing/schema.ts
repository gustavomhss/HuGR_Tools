import { z } from "zod";

export const BusinessServiceWeeklyBriefingInput = z.object({
  since: z
    .string()
    .optional()
    .describe(
      "ISO 8601 start timestamp for the incident review window. Defaults to 7 days before current time if not provided.",
    ),
  until: z
    .string()
    .optional()
    .describe(
      "ISO 8601 end timestamp for the incident review window. Defaults to current time if not provided.",
    ),
  statuses: z
    .array(z.string())
    .optional()
    .default(["triggered", "acknowledged", "resolved"])
    .describe(
      "Incident statuses to include in the briefing. Valid values: triggered, acknowledged, resolved.",
    ),
}).strict();

export type BusinessServiceWeeklyBriefingParams = z.infer<typeof BusinessServiceWeeklyBriefingInput>;
