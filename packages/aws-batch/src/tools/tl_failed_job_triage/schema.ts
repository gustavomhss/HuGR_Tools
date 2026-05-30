import { z } from "zod";

export const FailedJobTriageInput = z.object({
  job_queue: z.string().max(1024),
  limit: z.number().optional(),
});

export type FailedJobTriageParams = z.infer<typeof FailedJobTriageInput>;
