import { z } from "zod";

export const IamGroupListInput = z.object({
  limit: z.number().optional().default(50).describe("Max groups to return (default: 50)"),
  path_prefix: z.string().max(1024).optional().describe("Filter by IAM path prefix"),
  cursor: z.string().max(1024).optional().describe("Continuation token from a prior truncated call to page beyond 1,000 groups"),
});

export type IamGroupListParams = z.infer<typeof IamGroupListInput>;
