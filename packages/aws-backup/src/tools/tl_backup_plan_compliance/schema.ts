import { z } from "zod";

export const BackupPlanComplianceInput = z.object({
  plan_id: z.string().max(1024).optional().describe("Specific backup plan ID for deep inspection."),
  limit: z.number().optional().default(20).describe("Max backup plans to return (default: 20)"),
});

export type BackupPlanComplianceParams = z.infer<typeof BackupPlanComplianceInput>;
