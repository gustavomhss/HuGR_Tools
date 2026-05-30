import { z } from "zod";

export const OpsChargeRefundResolverInput = z.object({
  customer_id: z.string().max(1024).describe(
    "The Stripe customer ID (cus_xxx) whose charges will be retrieved and analyzed for duplicate detection or refund investigation",
  ),
  mode: z.enum(["duplicate_charge", "refund_stuck"]).optional().default("duplicate_charge").describe(
    "Resolution mode: 'duplicate_charge' detects duplicate charges for the customer, 'refund_stuck' diagnoses pending or failed refunds on a specific charge",
  ),
  charge_id: z.string().max(1024).optional().describe(
    "Specific Stripe charge ID (ch_xxx) to inspect directly; required when mode is 'refund_stuck' without listing all customer charges first",
  ),
  created_after: z.number().optional().describe(
    "Unix timestamp (seconds) to filter charges created at or after this time, narrowing the duplicate detection window",
  ),
  created_before: z.number().optional().describe(
    "Unix timestamp (seconds) to filter charges created at or before this time, narrowing the duplicate detection window",
  ),
  limit: z.number().optional().default(25).describe(
    "Maximum number of charges to retrieve in the initial list (1-100), used to control scan depth for duplicate detection",
  ),
}).strict();

export type OpsChargeRefundResolverParams = z.infer<typeof OpsChargeRefundResolverInput>;
