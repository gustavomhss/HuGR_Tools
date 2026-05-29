import { z } from "zod";

export const PreviewAliasStatusInput = z.object({
  project_id: z.string().describe("The Vercel project ID or name to look up deployments for"),
  branch: z.string().describe("The Git branch name used to filter deployments for the feature branch"),
  desired_alias: z
    .string()
    .optional()
    .describe("The alias hostname to check for availability against the resolved deployment"),
  team_id: z
    .string()
    .optional()
    .describe("The Vercel team ID to scope all API calls to the correct organization"),
  limit: z
    .number()
    .optional()
    .default(10)
    .describe("Maximum number of deployments to retrieve when searching for the branch deployment"),
}).strict();

export type PreviewAliasStatusParams = z.infer<typeof PreviewAliasStatusInput>;
