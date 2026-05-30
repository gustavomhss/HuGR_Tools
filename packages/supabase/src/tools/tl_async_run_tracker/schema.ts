import { z } from "zod";

export const AsyncRunTrackerInput = z.object({
  ref: z
    .string().max(256)
    .describe(
      "The Supabase project reference identifier (short alphanumeric string) for the project owning the async operation to investigate",
    ),
  run_id: z
    .string().max(1024)
    .optional()
    .describe(
      "Known ActionRun run ID to scope investigation to a specific run. If omitted, the most recent RUNNING or latest run is selected from the project action list.",
    ),
  branch_id: z
    .string().max(1024)
    .optional()
    .describe(
      "Branch ID or branch ref to fetch branch health for merge run correlation. Omit for restore or Postgres upgrade scenarios.",
    ),
}).strict();

export type AsyncRunTrackerParams = z.infer<typeof AsyncRunTrackerInput>;
