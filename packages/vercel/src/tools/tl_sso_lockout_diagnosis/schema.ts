import { z } from "zod";

export const SsoLockoutDiagnosisInput = z.object({
  team_id: z.string().max(1024).describe("The Vercel team ID to investigate for the SSO lockout incident"),
  user_email: z
    .string().max(320)
    .describe(
      "The email address of the user experiencing the SSO lockout to check membership and pending invitations",
    ),
  member_limit: z
    .number()
    .optional()
    .default(100)
    .describe(
      "Maximum number of team members to retrieve per page when searching for the locked-out user",
    ),
  cursor: z.string().optional().describe(
    "Pagination cursor — opaque token from a prior truncated response's pagination.nextCursor. Internally encodes offset for member pagination.",
  ),
}).strict();

export type SsoLockoutDiagnosisParams = z.infer<typeof SsoLockoutDiagnosisInput>;
