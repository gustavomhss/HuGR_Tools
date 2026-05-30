import { z } from "zod";

export const SessionCompromiseAssessmentInput = z.object({
  user_email: z.string().max(320).describe("Email address of the potentially compromised user to investigate"),
  page: z.number().optional().default(1).describe("Page number for paginated user list results (1-indexed)"),
  per_page: z.number().optional().default(50).describe("Number of users per page when listing user results"),
}).strict();

export type SessionCompromiseAssessmentParams = z.infer<typeof SessionCompromiseAssessmentInput>;
