import { z } from "zod";

export const WorkflowFinderInput = z.object({
  incident_id: z.string().max(1024).describe("The PagerDuty incident ID to find applicable response workflows for"),
  max_workflows: z.number().optional().default(5).describe("Maximum number of workflows to return in the ranked list"),
}).strict();

export type WorkflowFinderParams = z.infer<typeof WorkflowFinderInput>;
