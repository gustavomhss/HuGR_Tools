import { z } from "zod";
export const SSOAccountAssignmentReviewInput = z.object({
  instance_arn: z.string().max(1024).describe("SSO instance ARN"),
  permission_set_arn: z.string().max(1024).describe("Permission set ARN to review assignments for"),
  account_id: z.string().max(1024).describe("AWS account ID to check assignments"),
  cursor: z.string().max(1024).optional().describe("Pagination cursor returned from a prior truncated response (nextCursor value)"),
});
export type SSOAccountAssignmentReviewParams = z.infer<typeof SSOAccountAssignmentReviewInput>;
