import { z } from "zod";

export const JobQueueHealthInput = z.object({
  job_queues: z.array(z.string()).optional().describe("Job queue names or ARNs to inspect; omit to retrieve health status for all queues in the account"),
});

export type JobQueueHealthParams = z.infer<typeof JobQueueHealthInput>;
