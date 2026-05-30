import { z } from "zod";

export const GetQueryResultsInput = z.object({
  log_group_name: z.string().max(256).describe("Log group name to query"),
  query_string: z.string().max(1024).describe("CloudWatch Insights query (e.g., 'fields @timestamp, @message | filter @message like /ERROR/ | limit 20')"),
  hours: z.number().optional().default(1).describe("Lookback hours (default: 1)"),
});

export type GetQueryResultsParams = z.infer<typeof GetQueryResultsInput>;
