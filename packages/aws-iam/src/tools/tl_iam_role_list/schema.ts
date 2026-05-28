import { z } from "zod";

export const IamRoleListInput = z.object({
  limit: z.number().optional().default(50).describe("Max roles to return (default: 50)"),
  path_prefix: z.string().optional().describe("Filter by IAM path prefix (e.g., /service-role/)"),
});

export type IamRoleListParams = z.infer<typeof IamRoleListInput>;
