import { z } from "zod";
export const MacieFindingSummaryInput = z.object({ severity: z.string().max(1024).optional().describe("Min severity filter: low, medium, high (default: medium)"), limit: z.number().optional().describe("Max findings to return (default 25)") });
export type MacieFindingSummaryParams = z.infer<typeof MacieFindingSummaryInput>;
