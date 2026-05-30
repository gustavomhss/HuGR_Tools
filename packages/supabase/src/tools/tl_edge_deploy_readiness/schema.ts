import { z } from "zod";

export const EdgeDeployReadinessInput = z.object({
  ref: z
    .string().max(256)
    .describe(
      "The Supabase project reference identifier (short alphanumeric string, e.g. 'abcdefgh') used to scope all API calls",
    ),
  function_slug: z
    .string().max(1024)
    .optional()
    .describe(
      "Slug identifier of a specific edge function to validate. When provided, activates single-function mode (mode 1) and calls GET_ONE. When omitted, activates project-wide sweep mode (mode 2) listing all functions.",
    ),
}).strict();

export type EdgeDeployReadinessParams = z.infer<typeof EdgeDeployReadinessInput>;
