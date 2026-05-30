import { z } from "zod";

export const LogDrainConfigPreflightInput = z.object({
  team_id: z
    .string().max(1024)
    .describe(
      "The Vercel team ID to scope log drain and integration configuration lookups",
    ),
  drain_id: z
    .string().max(1024)
    .optional()
    .describe(
      "Existing log drain ID for post-creation verification — provide after creating the drain to confirm state",
    ),
}).strict();

export type LogDrainConfigPreflightParams = z.infer<
  typeof LogDrainConfigPreflightInput
>;
