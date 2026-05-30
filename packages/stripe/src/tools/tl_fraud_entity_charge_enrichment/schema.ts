import { z } from "zod";

export const FraudEntityChargeEnrichmentInput = z.object({
  created_after: z
    .number()
    .describe(
      "Unix timestamp (seconds) defining the start of the fraud investigation window. All disputes, EFW signals, and reviews created on or after this timestamp are included in the result set.",
    ),
  charge_id: z
    .string().max(1024)
    .optional()
    .describe(
      "Stripe charge ID (ch_xxx). If provided, narrows all queries to this specific charge and activates single-charge triage mode, bypassing the time window filter.",
    ),
  created_before: z
    .number()
    .optional()
    .describe(
      "Unix timestamp (seconds) defining the end of the fraud investigation window. Defaults to the current Unix timestamp if not provided.",
    ),
  limit: z
    .number()
    .optional()
    .default(25)
    .describe(
      "Maximum number of disputes to retrieve per query. Also bounds EFW and Review list calls to the same value to prevent excessive response size.",
    ),
  include_value_list_check: z
    .boolean()
    .optional()
    .default(false)
    .describe(
      "When true, activates EFW mode: computes a fraud_type frequency breakdown from EFW signals for risk_ops_manager block-list verification against Radar value list categories.",
    ),
}).strict();

export type FraudEntityChargeEnrichmentParams = z.infer<typeof FraudEntityChargeEnrichmentInput>;
