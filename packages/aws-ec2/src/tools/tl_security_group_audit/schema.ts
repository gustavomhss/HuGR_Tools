import { z } from "zod";

export const SecurityGroupAuditInput = z.object({
  group_ids: z.array(z.string()).optional().describe("Filter by specific security group IDs"),
  vpc_id: z.string().optional().describe("Filter by VPC ID"),
  limit: z.number().optional().default(50).describe("Max security groups to return (default: 50)"),
});

export type SecurityGroupAuditParams = z.infer<typeof SecurityGroupAuditInput>;
