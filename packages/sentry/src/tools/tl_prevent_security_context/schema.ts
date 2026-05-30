import { z } from "zod";

export const PreventSecurityContextInput = z.object({
  organization_slug: z.string().max(1024).describe("The Sentry organization slug or ID used to scope all API calls"),
  owner: z.string().max(1024).describe("VCS organization slug (e.g., GitHub org name or GitLab group name) used as the Prevent owner scope for repository endpoints"),
  finding_id: z.string().max(1024).nullable().optional().default(null).describe("Sentry Prevent finding ID to investigate. When provided, activates critical-finding mode and resolves blast-radius analysis path via c2"),
  repository: z.string().max(1024).nullable().optional().default(null).describe("Repository slug or name within the VCS owner scope. Required for onboarding mode when no finding_id is provided to identify the specific repository to profile"),
  provider: z.string().max(1024).optional().default("github").describe("VCS integration provider key used to filter the integration health gate (e.g., 'github', 'gitlab')"),
}).strict();

export type PreventSecurityContextParams = z.infer<typeof PreventSecurityContextInput>;
