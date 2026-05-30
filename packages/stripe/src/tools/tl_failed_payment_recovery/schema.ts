import { z } from "zod";

export const FailedPaymentRecoveryInput = z.object({
  invoice_id: z
    .string().max(1024)
    .describe(
      "The ID of the failed invoice to investigate for payment recovery (format: in_xxxxx)",
    ),
  credit_transaction_limit: z
    .number()
    .optional()
    .default(10)
    .describe(
      "Maximum number of recent credit balance transactions to return for recovery context",
    ),
}).strict();

export type FailedPaymentRecoveryParams = z.infer<typeof FailedPaymentRecoveryInput>;
