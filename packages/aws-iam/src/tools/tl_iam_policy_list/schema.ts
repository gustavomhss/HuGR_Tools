import { z } from "zod";

export const IamPolicyListInput = z.object({
  limit: z.number().optional().default(50).describe("Max policies to return (default: 50)"),
  scope: z.enum(["Local", "AWS", "All"]).optional().default("Local").describe("Policy scope: Local (customer), AWS (managed), All"),
  only_attached: z.boolean().optional().default(false).describe("Only return attached policies"),
  cursor: z.string().max(1024).optional().describe("Continuation token from a prior truncated call to page beyond 1,000 policies"),
});

export type IamPolicyListParams = z.infer<typeof IamPolicyListInput>;
