import { z } from "zod";

export const PrefixOnboardingReadinessInput = z.object({
  account_id: z.string().describe(
    "Cloudflare account ID that owns the BYOIP prefix inventory to validate against",
  ),
  new_prefix_cidr: z.string().describe(
    "New CIDR block to validate for onboarding (e.g., '203.0.113.0/22'). Used client-side for CIDR conflict detection against the existing inventory.",
  ),
  target_service: z.string().nullable().optional().default(null).describe(
    "Intended service name for binding the new prefix (e.g., 'magic_transit'). Used to highlight the target service in the available services list.",
  ),
}).strict();

export type PrefixOnboardingReadinessParams = z.infer<typeof PrefixOnboardingReadinessInput>;
