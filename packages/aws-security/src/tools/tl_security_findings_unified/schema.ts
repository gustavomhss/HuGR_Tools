import { z } from "zod";
export const SecurityFindingsUnifiedInput = z.object({ severity: z.string().max(1024).optional().describe("Severity label: CRITICAL, HIGH, MEDIUM, LOW (default: HIGH)"), limit: z.number().optional().describe("Max findings (default 25)") });
export type SecurityFindingsUnifiedParams = z.infer<typeof SecurityFindingsUnifiedInput>;
