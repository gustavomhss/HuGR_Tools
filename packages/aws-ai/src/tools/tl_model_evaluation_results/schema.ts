import { z } from "zod";
export const ModelEvaluationResultsInput = z.object({
  limit: z.number().optional().default(20).describe("Max evaluation jobs to return (default: 20)"),
});
export type ModelEvaluationResultsParams = z.infer<typeof ModelEvaluationResultsInput>;
