import { z } from "zod";

export const WorkflowIntegrationSetupInput = z.object({
  integration_name: z
    .string().max(256)
    .describe(
      "Name of the third-party workflow integration to look up in the PagerDuty integration catalog",
    ),
  workflow_name: z
    .string().max(256)
    .describe(
      "Name of the SEV-1 incident workflow in which to discover integration step insertion points",
    ),
  workflow_filter_exact: z
    .boolean()
    .optional()
    .default(false)
    .describe(
      "When true, match workflow_name exactly (case-insensitive); when false, use substring match",
    ),
}).strict();

export type WorkflowIntegrationSetupParams = z.infer<typeof WorkflowIntegrationSetupInput>;
