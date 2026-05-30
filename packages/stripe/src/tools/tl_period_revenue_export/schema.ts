import { z } from "zod";

export const PeriodRevenueExportInput = z.object({
  period_start: z.number().describe(
    "Unix timestamp (seconds) for the start of the billing period to export. Inclusive. Maps to created[gte] on Invoice and CreditNote list endpoints.",
  ),
  period_end: z.number().describe(
    "Unix timestamp (seconds) for the end of the billing period to export. Inclusive. Maps to created[lte] on Invoice and CreditNote list endpoints.",
  ),
  mode: z.enum(["reconciliation", "tax_audit"]).describe(
    "Export mode: 'reconciliation' for net revenue computation (Invoice + CreditNote only), or 'tax_audit' for full tax rate breakdown (Invoice + CreditNote + Tax settings + Tax rate detail).",
  ),
  status: z.string().max(256).optional().default("paid").describe(
    "Filter invoices by status. Accepted values: draft, open, paid, void, uncollectible. Defaults to 'paid' for reconciliation accuracy.",
  ),
  currency: z.string().max(256).optional().describe(
    "ISO 4217 lowercase currency code to filter invoices and credit notes (e.g., 'usd', 'eur'). If omitted, all currencies are returned.",
  ),
  limit: z.number().optional().default(100).describe(
    "Maximum number of invoices and credit notes to retrieve per page. Must be between 1 and 100. Stripe maximum is 100.",
  ),
  starting_after: z.string().max(1024).optional().describe(
    "Stripe pagination cursor — the ID of the last invoice from the previous page. Pass the ID returned in the truncation hint to fetch the next page.",
  ),
  ending_before: z.string().max(1024).optional().describe(
    "Stripe pagination cursor — the ID of the first invoice of the next page, for reverse pagination.",
  ),
}).strict();

export type PeriodRevenueExportParams = z.infer<typeof PeriodRevenueExportInput>;
