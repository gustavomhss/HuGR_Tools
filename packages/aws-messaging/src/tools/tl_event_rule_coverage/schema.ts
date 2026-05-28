import { z } from "zod";

export const EventRuleCoverageInput = z.object({
  event_bus_name: z.string().optional().describe("Event bus name (default: 'default')"),
});

export type EventRuleCoverageParams = z.infer<typeof EventRuleCoverageInput>;
