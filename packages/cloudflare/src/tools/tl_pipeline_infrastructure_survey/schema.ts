import { z } from "zod";

export const PipelineInfrastructureSurveyInput = z.object({
  account_id: z.string().max(1024).describe(
    "Cloudflare account ID to survey pipeline infrastructure resources within"
  ),
  focus_primitives: z.array(z.string().max(100)).optional().describe(
    "Subset of pipeline primitive types to include in the survey. Valid values: 'queues', 'pipelines', 'r2', 'hyperdrive', 'workers'. Omit to survey all."
  ),
  per_page: z.number().optional().default(50).describe(
    "Maximum number of resources to return per entity type during LIST calls. Controls pagination depth for large accounts."
  ),
}).strict();

export type PipelineInfrastructureSurveyParams = z.infer<typeof PipelineInfrastructureSurveyInput>;
