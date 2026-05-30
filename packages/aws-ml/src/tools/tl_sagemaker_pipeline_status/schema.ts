import { z } from "zod";

export const SagemakerPipelineStatusInput = z.object({
  pipeline_name: z.string().max(256).optional().describe("Specific pipeline name for execution history."),
  limit: z.number().optional().default(20).describe("Max pipelines or executions to return (default: 20)"),
});

export type SagemakerPipelineStatusParams = z.infer<typeof SagemakerPipelineStatusInput>;
