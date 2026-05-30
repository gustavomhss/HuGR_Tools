import { z } from "zod";

export const EventbridgeReplayStatusInput = z.object({
  event_source_arn: z.string().max(1024).optional().describe("Filter by event source ARN"),
});

export type EventbridgeReplayStatusParams = z.infer<typeof EventbridgeReplayStatusInput>;
