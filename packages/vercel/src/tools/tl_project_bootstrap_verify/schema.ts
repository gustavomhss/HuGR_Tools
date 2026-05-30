import { z } from "zod";

export const ProjectBootstrapVerifyInput = z.object({
  project_id_or_name: z
    .string().max(256)
    .describe(
      "The Vercel project ID or project name to verify bootstrap configuration for",
    ),
  team_id: z
    .string().max(1024)
    .optional()
    .describe(
      "Vercel team ID to scope the project and environment variable lookup to a specific team",
    ),
  required_env_keys: z
    .array(z.string().max(100))
    .optional()
    .describe(
      "List of environment variable key names that must be present in all three target environments (development, preview, production) — used to highlight mandatory vars missing from the matrix",
    ),
}).strict();

export type ProjectBootstrapVerifyParams = z.infer<
  typeof ProjectBootstrapVerifyInput
>;
