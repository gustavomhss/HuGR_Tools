import { z } from "zod";

export const IamRoleListInput = z.object({
  limit: z.number().optional().default(50).describe("Max roles to return (default: 50)"),
  path_prefix: z.string().max(1024).optional().describe("Filter by IAM path prefix (e.g., /service-role/)"),
  cursor: z.string().max(1024).optional().describe("Continuation token from a prior truncated call to page beyond 1,000 roles"),
});

export type IamRoleListParams = z.infer<typeof IamRoleListInput>;
