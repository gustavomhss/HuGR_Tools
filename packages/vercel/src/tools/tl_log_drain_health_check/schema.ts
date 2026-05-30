import { z } from "zod";

export const LogDrainHealthCheckInput = z.object({
  drain_id: z.string().max(1024).describe("The unique ID of the log drain to investigate for health and delivery issues"),
  team_id: z.string().max(1024).optional().describe("Vercel team ID to scope the log drain requests to a specific team account"),
}).strict();

export type LogDrainHealthCheckParams = z.infer<typeof LogDrainHealthCheckInput>;
