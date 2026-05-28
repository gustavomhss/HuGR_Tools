import { z } from "zod";

export const SslPolicyCheckInput = z.object({
  project_ref: z.string().describe(
    "The Supabase project reference (short alphanumeric identifier, e.g. 'abcdefghijklmnop') whose SSL enforcement policy will be retrieved."
  ),
});

export type SslPolicyCheckParams = z.infer<typeof SslPolicyCheckInput>;
