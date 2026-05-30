import { z } from "zod";

export const TeamEnvironmentHygieneInput = z.object({
  organization_slug: z
    .string().max(1024)
    .describe("The organization slug used to scope all Sentry API requests"),
  team_slug: z
    .string().max(1024)
    .describe("The team slug identifying the team whose owned projects will be audited for environment hygiene"),
  standard_env_names: z
    .array(z.string().max(100))
    .optional()
    .default(["production", "staging", "development", "dev", "prod", "test", "qa"])
    .describe("List of accepted standard environment name strings; any environment name not in this list is flagged as non-standard"),
  include_hidden: z
    .boolean()
    .optional()
    .default(false)
    .describe("When true, hidden environments are included in the inventory; when false they are excluded from output"),
}).strict();

export type TeamEnvironmentHygieneParams = z.infer<typeof TeamEnvironmentHygieneInput>;
