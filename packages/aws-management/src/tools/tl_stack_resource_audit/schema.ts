import { z } from "zod";

export const StackResourceAuditInput = z.object({
  stack_name: z.string().describe("CloudFormation stack name or ID to audit resources for"),
});

export type StackResourceAuditParams = z.infer<typeof StackResourceAuditInput>;
