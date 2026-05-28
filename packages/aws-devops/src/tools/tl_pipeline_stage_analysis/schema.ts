import { z } from "zod";

export const PipelineStageAnalysisInput = z.object({
  pipeline_name: z.string().describe("Pipeline name"),
});

export type PipelineStageAnalysisParams = z.infer<typeof PipelineStageAnalysisInput>;
