import { z } from "zod";

export const FilterLogEventsInput = z.object({
  log_group_name: z.string().max(256).describe("Log group name (e.g., /aws/lambda/my-func)"),
  filter_pattern: z.string().max(4096).optional().describe("CloudWatch filter pattern (e.g., 'ERROR', '{ $.level = \"ERROR\" }')"),
  log_stream_names: z.array(z.string().max(100)).optional().describe("Specific stream names to search"),
  hours: z.number().optional().default(1).describe("Lookback hours (default: 1)"),
  limit: z.number().optional().default(100).describe("Max events to return (default: 100)"),
});

export type FilterLogEventsParams = z.infer<typeof FilterLogEventsInput>;
