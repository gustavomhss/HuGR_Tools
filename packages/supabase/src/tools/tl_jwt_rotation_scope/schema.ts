import { z } from "zod";

export const JwtRotationScopeInput = z.object({
  project_ref: z.string().describe(
    "The Supabase project reference identifier (short alphanumeric string, e.g. abcdefghijkl) used to scope all API calls",
  ),
  secret_name_filter: z
    .string()
    .optional()
    .default("JWT")
    .describe(
      "Case-insensitive substring used to filter which secret names are flagged as JWT-related in the blast radius report",
    ),
});

export type JwtRotationScopeParams = z.infer<typeof JwtRotationScopeInput>;
