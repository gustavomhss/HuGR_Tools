import { z } from "zod";

export const OrchestrationPipelineInspectorInput = z.object({
  orchestration_id: z
    .string().max(1024)
    .describe("The unique ID of the event orchestration pipeline to inspect"),
  cache_variable_limit: z
    .number()
    .optional()
    .default(25)
    .describe("Maximum number of cache variables to return in the listing (1–100)"),
}).strict();

export type OrchestrationPipelineInspectorParams = z.infer<typeof OrchestrationPipelineInspectorInput>;
