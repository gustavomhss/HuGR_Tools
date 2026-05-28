import { z } from "zod";

export const PipelineExecutionHistoryInput = z.object({
  pipeline_name: z.string().describe("Pipeline name"),
});

export type PipelineExecutionHistoryParams = z.infer<typeof PipelineExecutionHistoryInput>;
