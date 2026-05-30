import { z } from "zod";

export const SagemakerFeatureStoreInput = z.object({
  feature_group_name: z.string().max(256).optional().describe("Specific feature group name for deep inspection."),
  limit: z.number().optional().default(20).describe("Max feature groups to return (default: 20)"),
});

export type SagemakerFeatureStoreParams = z.infer<typeof SagemakerFeatureStoreInput>;
