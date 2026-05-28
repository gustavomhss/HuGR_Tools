import { z } from "zod";

export const QueueDepthMonitorInput = z.object({
  threshold: z.number().optional().describe("Alert threshold for message count (default: 100)"),
});

export type QueueDepthMonitorParams = z.infer<typeof QueueDepthMonitorInput>;
