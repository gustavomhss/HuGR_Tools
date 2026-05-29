import { z } from "zod";

export const CustomFieldSchemaCheckInput = z.object({
  field_name: z
    .string()
    .describe(
      "Proposed display name for the new custom field to check for naming conflicts against existing fields",
    ),
  service_id: z
    .string()
    .optional()
    .nullable()
    .describe(
      "Service ID to verify current custom field visibility and values on a specific target service",
    ),
  data_type: z
    .string()
    .optional()
    .nullable()
    .describe(
      "Proposed data type for the new field (string, datetime, boolean, url, single_select, multi_select) to detect type-level conflicts",
    ),
  team_id: z
    .string()
    .optional()
    .nullable()
    .describe(
      "Filter the service list to a specific team to narrow visibility context for field deployment planning",
    ),
}).strict();

export type CustomFieldSchemaCheckParams = z.infer<typeof CustomFieldSchemaCheckInput>;
