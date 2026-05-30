import { z } from "zod";
export const SSOPermissionSetAuditInput = z.object({ instance_arn: z.string().max(1024).optional().describe("SSO instance ARN (auto-detected if only one instance exists)"), limit: z.number().optional().describe("Max permission sets to return (default 50)") });
export type SSOPermissionSetAuditParams = z.infer<typeof SSOPermissionSetAuditInput>;
