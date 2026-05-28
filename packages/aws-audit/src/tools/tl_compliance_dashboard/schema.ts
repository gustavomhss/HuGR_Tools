import { z } from "zod";
export const ComplianceDashboardInput = z.object({
  filter_compliant: z.boolean().optional().describe("If true, only show non-compliant rules (default false)"),
});
export type ComplianceDashboardParams = z.infer<typeof ComplianceDashboardInput>;
