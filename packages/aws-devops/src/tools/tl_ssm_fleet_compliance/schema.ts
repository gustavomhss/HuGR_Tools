import { z } from "zod";

export const SsmFleetComplianceInput = z.object({
  max_instances: z.number().optional().describe("Max instances to return (default: 50)"),
});

export type SsmFleetComplianceParams = z.infer<typeof SsmFleetComplianceInput>;
