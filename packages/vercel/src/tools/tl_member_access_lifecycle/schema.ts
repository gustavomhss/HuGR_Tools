import { z } from "zod";

export const MemberAccessLifecycleInput = z.object({
  team_id: z.string().describe("The Vercel team ID or slug scoping this member access lifecycle check"),
  member_uid: z.string().describe("The user ID or email address of the member being onboarded or offboarded"),
  mode: z.enum(["onboard", "offboard"]).optional().default("onboard").describe("Lifecycle operation mode: 'onboard' verifies member is present in team and all groups, 'offboard' verifies full removal"),
  access_group_names: z.array(z.string()).nullable().default(null).describe("Specific access group names to check; if omitted or empty, all team access groups are checked"),
}).strict();

export type MemberAccessLifecycleParams = z.infer<typeof MemberAccessLifecycleInput>;
