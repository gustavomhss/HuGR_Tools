import { z } from "zod";

export const BrokenEnvRecoveryCheckInput = z.object({
  project_id_or_name: z.string().describe("The Vercel project ID or name to diagnose — used to scope env var lookup, project state, and deployment queries"),
  env_var_key: z.string().describe("The environment variable key suspected to be missing or broken in production (e.g. DATABASE_URL, API_SECRET)"),
  team_id: z.string().optional().describe("Vercel team ID or slug to scope all API calls to a specific team; omit to use the personal account"),
  target: z.string().optional().default("production").describe("The deployment environment target to check the env var against — one of 'production', 'preview', or 'development'"),
}).strict();

export type BrokenEnvRecoveryCheckParams = z.infer<typeof BrokenEnvRecoveryCheckInput>;
