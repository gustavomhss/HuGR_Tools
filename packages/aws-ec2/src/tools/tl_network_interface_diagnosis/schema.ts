import { z } from "zod";

export const NetworkInterfaceDiagnosisInput = z.object({
  instance_id: z.string().max(1024).optional().describe("Filter ENIs by attached instance ID"),
  vpc_id: z.string().max(1024).optional().describe("Filter ENIs by VPC ID"),
  limit: z.number().optional().default(50).describe("Max ENIs to return (default: 50)"),
});

export type NetworkInterfaceDiagnosisParams = z.infer<typeof NetworkInterfaceDiagnosisInput>;
