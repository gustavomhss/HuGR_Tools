import { z } from "zod";

export const DescribeLogStreamsInput = z.object({
  log_group_name: z.string().max(256).describe("Log group name (e.g., /aws/lambda/my-func)"),
  order_by: z.enum(["LogStreamName", "LastEventTime"]).optional().default("LastEventTime").describe("Sort order (default: LastEventTime)"),
  descending: z.boolean().optional().default(true).describe("Sort descending (default: true)"),
  limit: z.number().optional().default(25).describe("Max streams to return (default: 25)"),
});

export type DescribeLogStreamsParams = z.infer<typeof DescribeLogStreamsInput>;
