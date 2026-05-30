import { z } from "zod";

export const TransactionDisputeEvidenceChainInput = z.object({
  dispute_id: z
    .string().max(1024)
    .optional()
    .describe(
      "The Issuing dispute ID (idp_xxx) used as the primary entry point in dispute-first mode. Required if transaction_id is not provided.",
    ),
  transaction_id: z
    .string().max(1024)
    .optional()
    .describe(
      "The Issuing transaction ID (ipi_xxx) used as the primary entry point in transaction-first mode. Required if dispute_id is not provided.",
    ),
}).strict();

export type TransactionDisputeEvidenceChainParams = z.infer<
  typeof TransactionDisputeEvidenceChainInput
>;
