import { z } from "zod";
import { projectRefSchema } from "../../schemas/common.js";

export const JwtRotationScopeInput = z.object({
  project_ref: projectRefSchema.describe(
    "The Supabase project reference identifier (short alphanumeric string, e.g. abcdefghijkl) used to scope all API calls",
  ),
  secret_name_filter: z
    .string().max(4096)
    .optional()
    .default("JWT")
    .describe(
      "Case-insensitive substring used to filter which secret names are flagged as JWT-related in the blast radius report",
    ),
}).strict();

export type JwtRotationScopeParams = z.infer<typeof JwtRotationScopeInput>;
