import { z } from "zod";
import { projectRefSchema } from "../../schemas/common.js";

export const SslPolicyCheckInput = z.object({
  project_ref: projectRefSchema.describe(
    "The Supabase project reference (short alphanumeric identifier, e.g. 'abcdefghijklmnop') whose SSL enforcement policy will be retrieved."
  ),
}).strict();

export type SslPolicyCheckParams = z.infer<typeof SslPolicyCheckInput>;
