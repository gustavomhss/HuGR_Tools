import { z } from "zod";

export const TeamRosterSyncCheckInput = z.object({
  team_id: z
    .string().max(1024)
    .describe("PagerDuty team ID to audit for roster and schedule layer sync consistency."),
  schedule_id: z
    .string().max(1024)
    .optional()
    .describe(
      "Specific schedule ID to inspect for ghost layer entries. When omitted, the first schedule associated with the team is inspected automatically.",
    ),
}).strict();

export type TeamRosterSyncCheckParams = z.infer<typeof TeamRosterSyncCheckInput>;
