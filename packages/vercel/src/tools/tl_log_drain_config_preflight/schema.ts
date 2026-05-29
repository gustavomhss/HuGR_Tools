import { z } from "zod";

export const LogDrainConfigPreflightInput = z.object({
  team_id: z
    .string()
    .describe(
      "The Vercel team ID to scope log drain and integration configuration lookups",
    ),
  drain_id: z
    .string()
    .optional()
    .describe(
      "Existing log drain ID for post-creation verification — provide after creating the drain to confirm state",
    ),
}).strict();

export type LogDrainConfigPreflightParams = z.infer<
  typeof LogDrainConfigPreflightInput
>;
