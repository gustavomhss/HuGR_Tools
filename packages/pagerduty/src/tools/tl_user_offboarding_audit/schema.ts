import { z } from "zod";

export const UserOffboardingAuditInput = z.object({
  user_email: z
    .string().max(320)
    .describe(
      "Email address of the user being offboarded. Used to locate the PagerDuty account.",
    ),
  verify_mode: z
    .boolean()
    .optional()
    .default(false)
    .describe(
      "When true, treats a 404 on the final user lookup as confirmation of successful deletion rather than an error.",
    ),
}).strict();

export type UserOffboardingAuditParams = z.infer<typeof UserOffboardingAuditInput>;
