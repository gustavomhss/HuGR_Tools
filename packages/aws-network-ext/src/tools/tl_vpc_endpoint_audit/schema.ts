import { z } from "zod";

export const VpcEndpointAuditInput = z.object({
  vpc_id: z.string().max(1024).optional().describe("Filter VPC endpoints by VPC ID (optional, lists all if omitted)"),
  service_name: z.string().max(256).optional().describe("Filter by service name pattern (e.g. 'com.amazonaws.us-east-1.s3')"),
});

export type VpcEndpointAuditParams = z.infer<typeof VpcEndpointAuditInput>;
