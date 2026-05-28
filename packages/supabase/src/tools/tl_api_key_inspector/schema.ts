import { z } from "zod";

export const ApiKeyInspectorInput = z.object({
  project_ref: z
    .string()
    .describe(
      "The Supabase project reference (short alphanumeric identifier, e.g. 'abcdefghijklmnop') used to scope the API key lookup.",
    ),
  key_id: z
    .string()
    .optional()
    .describe(
      "Optional API key ID to filter results to a single specific key. If omitted, all project API keys are returned.",
    ),
});

export type ApiKeyInspectorParams = z.infer<typeof ApiKeyInspectorInput>;
