import { z } from "zod";

export const CancellationSpikeAnalysisInput = z.object({
  window_start: z
    .number()
    .describe("Unix timestamp in seconds marking the start of the cancellation analysis window"),
  window_end: z
    .number()
    .describe("Unix timestamp in seconds marking the end of the cancellation analysis window"),
  limit: z
    .number()
    .optional()
    .default(100)
    .describe("Maximum number of canceled subscriptions to retrieve (1–100) for the analysis"),
  plan_id: z
    .string().max(1024)
    .optional()
    .describe("Stripe Price ID to restrict the cancellation analysis to a specific subscription plan"),
}).strict();

export type CancellationSpikeAnalysisParams = z.infer<typeof CancellationSpikeAnalysisInput>;
