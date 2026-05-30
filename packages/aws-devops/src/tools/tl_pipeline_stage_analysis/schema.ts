import { z } from "zod";

export const PipelineStageAnalysisInput = z.object({
  pipeline_name: z.string().max(256).describe("Pipeline name"),
});

export type PipelineStageAnalysisParams = z.infer<typeof PipelineStageAnalysisInput>;
