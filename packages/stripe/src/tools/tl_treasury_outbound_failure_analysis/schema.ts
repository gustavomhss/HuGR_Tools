import { z } from "zod";

export const TreasuryOutboundFailureAnalysisInput = z.object({
  financial_account_id: z
    .string().max(1024)
    .describe(
      "The ID of the Treasury FinancialAccount to investigate (prefix: fa_). All failed OutboundPayments and transaction entries are scoped to this account.",
    ),
  outbound_payment_id: z
    .string().max(1024)
    .optional()
    .describe(
      "Specific OutboundPayment ID to drill into for detailed analysis (prefix: obp_). When omitted, the most recently failed payment from the list is used.",
    ),
  status: z
    .string().max(256)
    .optional()
    .default("returned")
    .describe(
      "Filter OutboundPayments by status. Accepted values: returned, canceled, failed. Defaults to returned (bank-returned payments).",
    ),
  created_gte: z
    .number()
    .optional()
    .describe(
      "Unix timestamp (seconds). Only include OutboundPayments created at or after this time. Use to narrow the failure window.",
    ),
  created_lte: z
    .number()
    .optional()
    .describe(
      "Unix timestamp (seconds). Only include OutboundPayments created at or before this time. Use to narrow the failure window.",
    ),
  limit: z
    .number()
    .optional()
    .default(25)
    .describe(
      "Maximum number of failed OutboundPayments to retrieve from the list endpoint. Must be between 1 and 100.",
    ),
}).strict();

export type TreasuryOutboundFailureAnalysisParams = z.infer<typeof TreasuryOutboundFailureAnalysisInput>;
