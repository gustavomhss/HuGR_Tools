import { z } from "zod";
import { projectRefSchema } from "../../schemas/common.js";

export const UserMfaProfileInput = z.object({
  project_ref: projectRefSchema.describe("Supabase project reference identifier used to scope all auth API calls to the correct project"),
  user_id: z.string().max(1024).optional().describe("UUID of the specific user to investigate; triggers INDIVIDUAL mode when provided"),
  email: z.string().max(320).optional().describe("Email address to search for the target user; used in INDIVIDUAL mode when user_id is absent"),
  page: z.number().optional().default(1).describe("Page number for paginated user listing in AUDIT mode"),
  per_page: z.number().optional().default(50).describe("Number of users to return per page in AUDIT mode"),
}).strict();

export type UserMfaProfileParams = z.infer<typeof UserMfaProfileInput>;
