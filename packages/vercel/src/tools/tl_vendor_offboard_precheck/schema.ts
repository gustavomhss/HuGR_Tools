import { z } from "zod";

export const VendorOffboardPrecheckInput = z.object({
  integration_configuration_id: z
    .string().max(1024)
    .describe(
      "The integration configuration ID of the vendor being offboarded, used to scope all dependency lookups across log drains and marketplace installations",
    ),
  team_id: z
    .string().max(1024)
    .optional()
    .describe(
      "Vercel team ID to scope the offboarding check to a specific team; defaults to personal account if omitted",
    ),
}).strict();

export type VendorOffboardPrecheckParams = z.infer<typeof VendorOffboardPrecheckInput>;
