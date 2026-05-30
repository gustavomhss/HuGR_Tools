import { z } from "zod";

export const GetLogEventsInput = z.object({
  log_group_name: z.string().max(256).describe("Log group name"),
  log_stream_name: z.string().max(256).describe("Log stream name"),
  start_from_head: z.boolean().optional().default(false).describe("Start from oldest (true) or newest (false, default)"),
  limit: z.number().optional().default(50).describe("Max events to return (default: 50)"),
});

export type GetLogEventsParams = z.infer<typeof GetLogEventsInput>;
