import { z } from "zod";

export const ProjectBootstrapVerifyInput = z.object({
  project_id_or_name: z
    .string()
    .describe(
      "The Vercel project ID or project name to verify bootstrap configuration for",
    ),
  team_id: z
    .string()
    .optional()
    .describe(
      "Vercel team ID to scope the project and environment variable lookup to a specific team",
    ),
  required_env_keys: z
    .array(z.string())
    .optional()
    .describe(
      "List of environment variable key names that must be present in all three target environments (development, preview, production) — used to highlight mandatory vars missing from the matrix",
    ),
}).strict();

export type ProjectBootstrapVerifyParams = z.infer<
  typeof ProjectBootstrapVerifyInput
>;
