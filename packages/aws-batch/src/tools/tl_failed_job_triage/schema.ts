import { z } from "zod";

export const FailedJobTriageInput = z.object({
  job_queue: z.string(),
  limit: z.number().optional(),
});

export type FailedJobTriageParams = z.infer<typeof FailedJobTriageInput>;
