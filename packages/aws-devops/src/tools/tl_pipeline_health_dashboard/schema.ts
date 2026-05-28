import { z } from "zod";

export const PipelineHealthDashboardInput = z.object({
  max_pipelines: z.number().optional().describe("Max pipelines to return (default: 50)"),
});

export type PipelineHealthDashboardParams = z.infer<typeof PipelineHealthDashboardInput>;
