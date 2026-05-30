import { z } from "zod";
export const InspectorFindingDetailsInput = z.object({ severity: z.string().max(1024).optional().describe("Severity: CRITICAL, HIGH, MEDIUM, LOW (default HIGH)"), limit: z.number().optional().describe("Max findings (default 25)") });
export type InspectorFindingDetailsParams = z.infer<typeof InspectorFindingDetailsInput>;
