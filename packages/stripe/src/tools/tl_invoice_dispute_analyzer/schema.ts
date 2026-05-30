import { z } from "zod";

export const InvoiceDisputeAnalyzerInput = z.object({
  invoice_id: z.string().max(1024).describe("Stripe invoice ID (in_xxx) of the invoice the customer is disputing"),
  customer_id: z.string().max(1024).describe("Stripe customer ID (cus_xxx) of the customer who filed the dispute"),
  lookback_days: z
    .number()
    .optional()
    .default(90)
    .describe("Number of days to look back when listing customer invoices for duplicate detection"),
  invoice_list_limit: z
    .number()
    .optional()
    .default(20)
    .describe("Maximum number of customer invoices to retrieve when scanning for duplicates (max 100)"),
}).strict();

export type InvoiceDisputeAnalyzerParams = z.infer<typeof InvoiceDisputeAnalyzerInput>;
