import { z } from "zod";

export const DistributedTraceAnalysisInput = z.object({
  start_time: z.string().max(1024).optional().describe("Start time ISO string (default: 1 hour ago)"),
  end_time: z.string().max(1024).optional().describe("End time ISO string (default: now)"),
});

export type DistributedTraceAnalysisParams = z.infer<typeof DistributedTraceAnalysisInput>;
