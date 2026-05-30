import { z } from "zod";

export const JobQueueHealthInput = z.object({
  job_queues: z.array(z.string().max(100)).optional(),
});

export type JobQueueHealthParams = z.infer<typeof JobQueueHealthInput>;
