import { z } from "zod";

export const InterconnectCapacityReviewInput = z.object({
  account_id: z.string().max(1024).describe(
    "Cloudflare account identifier scoping all CNI API calls",
  ),
  facility: z.string().max(1024).describe(
    "Target facility name to filter interconnects (e.g., Equinix DA1)",
  ),
  interconnect_id: z.string().max(1024).describe(
    "Identifier (icon) of the overloaded or high-utilization interconnect to inspect",
  ),
  include_unavailable_slots: z.boolean().optional().default(false).describe(
    "When true, includes slots that are not currently available in the slot listing",
  ),
}).strict();

export type InterconnectCapacityReviewParams = z.infer<typeof InterconnectCapacityReviewInput>;
