import { z } from "zod";

export const DescribeLogGroupsInput = z.object({
  log_group_name_prefix: z.string().max(1024).optional().describe("Filter by log group name prefix (e.g., /aws/lambda/)"),
  limit: z.number().optional().default(50).describe("Max log groups to return (default: 50)"),
});

export type DescribeLogGroupsParams = z.infer<typeof DescribeLogGroupsInput>;
