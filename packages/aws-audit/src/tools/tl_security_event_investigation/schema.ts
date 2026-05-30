import { z } from "zod";

export const SecurityEventInvestigationInput = z.object({
  event_name: z.string().max(256).optional().describe("Specific API event name to search (e.g., ConsoleLogin, DeleteTrail)"),
  username: z.string().max(256).optional().describe("IAM username to filter events"),
  hours: z.number().optional().describe("Hours to look back (default 24, max 168)"),
});

export type SecurityEventInvestigationParams = z.infer<typeof SecurityEventInvestigationInput>;
