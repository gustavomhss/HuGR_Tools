import { z } from "zod";

export const MemberTeamReadinessInput = z.object({
  organization_slug: z.string().max(1024).describe("Slug of the Sentry organization scoping all API calls"),
  team_slug: z.string().max(1024).describe("Slug of the target team to evaluate the member's readiness for assignment"),
  member_email: z.string().max(320).describe("Email address of the member to evaluate for provisioning readiness"),
  query: z.string().max(4096).optional().describe("Search query to pre-filter the member list and reduce response size in large organizations (e.g. an email prefix)"),
}).strict();

export type MemberTeamReadinessParams = z.infer<typeof MemberTeamReadinessInput>;
