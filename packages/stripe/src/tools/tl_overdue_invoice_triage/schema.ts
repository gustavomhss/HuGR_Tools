import { z } from "zod";

export const OverdueInvoiceTriageInput = z.object({
  due_date_before: z
    .number()
    .optional()
    .describe(
      "Unix timestamp — only invoices with due_date at or before this value are included. Defaults to the current time so all past-due open invoices are returned.",
    ),
  limit: z
    .number()
    .optional()
    .default(20)
    .describe(
      "Maximum number of overdue invoices to include in the triage batch. Keep small to avoid rate-limit pressure on subsequent per-invoice enrichment calls.",
    ),
  customer_id: z
    .string().max(1024)
    .optional()
    .describe(
      "Stripe customer ID (cus_xxx). When provided, restricts the triage to open invoices belonging to this specific customer only.",
    ),
}).strict();

export type OverdueInvoiceTriageParams = z.infer<typeof OverdueInvoiceTriageInput>;
