import { z } from "zod";

export const SagemakerModelInventoryInput = z.object({
  model_name: z.string().max(256).optional().describe("Specific model name for deep inspection."),
  limit: z.number().optional().default(20).describe("Max models to return (default: 20)"),
});

export type SagemakerModelInventoryParams = z.infer<typeof SagemakerModelInventoryInput>;
