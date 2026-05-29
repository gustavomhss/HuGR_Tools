import { z } from "zod";

export const InactiveLicenseHunterInput = z.object({
  inactivity_threshold_days: z
    .number()
    .optional()
    .default(90)
    .describe(
      "Number of days without a login session to classify a license holder as inactive. Users with no session in this window are flagged as inactive candidates.",
    ),
  schedule_lookahead_days: z
    .number()
    .optional()
    .default(30)
    .describe(
      "Number of future days to scan for on-call schedule entries when checking rotation conflicts for inactive candidates.",
    ),
}).strict();

export type InactiveLicenseHunterParams = z.infer<typeof InactiveLicenseHunterInput>;
