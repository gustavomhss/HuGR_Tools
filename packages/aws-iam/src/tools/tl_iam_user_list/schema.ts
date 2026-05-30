import { z } from "zod";

export const IamUserListInput = z.object({
  limit: z.number().optional().default(50).describe("Max users to return (default: 50)"),
  path_prefix: z.string().max(1024).optional().describe("Filter by IAM path prefix (e.g., /engineering/)"),
  cursor: z.string().max(1024).optional().describe("Continuation token from a prior truncated call to page beyond 1,000 users"),
});

export type IamUserListParams = z.infer<typeof IamUserListInput>;
