import { z } from "zod";

export const CardProvisioningAuditInput = z.object({
  account_id: z.string().max(1024).describe(
    "The connected Stripe account ID to check issuing program capacity and card program status (e.g., acct_xxx)",
  ),
  cardholder_ids: z.array(z.string().max(100)).describe(
    "Array of new employee cardholder IDs (ich_xxx) from the HR onboarding batch to audit for duplicate cards and provisioning status",
  ),
  provisioning_after: z.number().describe(
    "Unix timestamp marking the start of the provisioning window; only cards created at or after this time will be included in batch status verification",
  ),
  expected_status: z.string().max(1024).default("inactive").describe(
    "Expected card status after successful provisioning; cards not matching this status will be flagged as failures",
  ),
  card_limit: z.number().default(100).describe(
    "Maximum number of cards to retrieve per list API call; increase for large card programs",
  ),
}).strict();

export type CardProvisioningAuditParams = z.infer<typeof CardProvisioningAuditInput>;
