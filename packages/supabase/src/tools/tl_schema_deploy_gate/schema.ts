import { z } from "zod";
import { projectRefSchema } from "../../schemas/common.js";

export const SchemaDeployGateInput = z.object({
  project_ref: projectRefSchema.describe(
    "The Supabase project reference ID (e.g. 'abcdefghijklmnop') whose migration state and database pooler configuration will be evaluated for deploy readiness.",
  ),
  migration_version: z
    .string().max(1024)
    .nullish()
    .default(null)
    .describe(
      "Specific migration version timestamp (e.g. '20240101120000') to retrieve full SQL body and detailed status for. If omitted, only the migration list summary is evaluated.",
    ),
}).strict();

export type SchemaDeployGateParams = z.infer<typeof SchemaDeployGateInput>;
