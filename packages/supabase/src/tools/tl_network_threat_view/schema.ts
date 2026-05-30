import { z } from "zod";
import { projectRefSchema } from "../../schemas/common.js";

export const NetworkThreatViewInput = z.object({
  project_ref: projectRefSchema.describe(
    "Supabase project reference identifier (short alphanumeric string, e.g. 'abcdefghijkl')",
  ),
  ip_addresses: z
    .array(z.string().max(100))
    .optional()
    .describe(
      "Optional list of specific IP addresses or CIDR ranges to filter network bans. Omit to retrieve all active bans.",
    ),
}).strict();

export type NetworkThreatViewParams = z.infer<typeof NetworkThreatViewInput>;
