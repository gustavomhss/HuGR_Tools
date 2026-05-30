import { z } from "zod";
export const GuardDutyFindingDetailsInput = z.object({ detector_id: z.string().max(1024).describe("GuardDuty detector ID"), severity: z.string().max(1024).optional().describe("Min severity: low, medium, high (default: medium)"), limit: z.number().optional().describe("Max findings (default 20)") });
export type GuardDutyFindingDetailsParams = z.infer<typeof GuardDutyFindingDetailsInput>;
