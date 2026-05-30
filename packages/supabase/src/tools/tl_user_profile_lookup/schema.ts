import { z } from "zod";

export const UserProfileLookupInput = z.object({
  user_id: z.string().max(1024).describe("UUID of the user account to retrieve from the Supabase Auth admin panel"),
}).strict();

export type UserProfileLookupParams = z.infer<typeof UserProfileLookupInput>;
