import { z } from "zod";

export const EventSourceTriageInput = z.object({
  function_name: z.string().max(256).optional().describe("Filter by function name"),
  event_source_arn: z.string().max(1024).optional().describe("Filter by event source ARN"),
  limit: z.number().optional().default(50).describe("Max mappings to return (default: 50)"),
});

export type EventSourceTriageParams = z.infer<typeof EventSourceTriageInput>;
