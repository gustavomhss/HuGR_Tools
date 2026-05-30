import { z } from "zod";
import { projectRefSchema } from "../../schemas/common.js";

export const ApiKeyInspectorInput = z.object({
  project_ref: projectRefSchema.describe(
    "The Supabase project reference (short alphanumeric identifier, e.g. 'abcdefghijklmnop') used to scope the API key lookup.",
  ),
  key_id: z
    .string().max(1024)
    .optional()
    .describe(
      "Optional API key ID to filter results to a single specific key. If omitted, all project API keys are returned.",
    ),
}).strict();

export type ApiKeyInspectorParams = z.infer<typeof ApiKeyInspectorInput>;
