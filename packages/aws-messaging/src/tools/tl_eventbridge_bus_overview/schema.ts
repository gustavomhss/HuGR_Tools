import { z } from "zod";

export const EventbridgeBusOverviewInput = z.object({
  max_buses: z.number().optional().describe("Max event buses to return (default: 20)"),
});

export type EventbridgeBusOverviewParams = z.infer<typeof EventbridgeBusOverviewInput>;
