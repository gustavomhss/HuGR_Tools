import { z } from "zod";

export const XrayInsightSummaryInput = z.object({
  start_time: z.string().optional().describe("Start time ISO string (default: 24h ago)"),
  end_time: z.string().optional().describe("End time ISO string (default: now)"),
});

export type XrayInsightSummaryParams = z.infer<typeof XrayInsightSummaryInput>;
