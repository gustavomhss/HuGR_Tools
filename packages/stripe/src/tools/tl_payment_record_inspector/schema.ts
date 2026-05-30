import { z } from "zod";

export const PaymentRecordInspectorInput = z.object({
  created_after: z
    .number()
    .describe(
      "Unix timestamp (seconds since epoch) marking the start of the audit period for listing payment attempt records.",
    ),
  created_before: z
    .number()
    .optional()
    .describe(
      "Unix timestamp (seconds since epoch) marking the end of the audit period. Defaults to current time if omitted.",
    ),
  limit: z
    .number()
    .optional()
    .default(100)
    .describe(
      "Maximum number of payment attempt records to retrieve for baseline count. Stripe maximum is 100.",
    ),
  payment_record_id: z
    .string().max(1024)
    .optional()
    .describe(
      "Specific payment record ID (pr_xxx) to inspect field structure. If omitted, resolved automatically from the first result in the attempt records list.",
    ),
}).strict();

export type PaymentRecordInspectorParams = z.infer<typeof PaymentRecordInspectorInput>;
