import { z } from "zod";

export const QuarterlyTaxReconciliationInput = z.object({
  period_start: z.number().describe(
    "Unix timestamp (seconds) for the start of the quarter to reconcile, e.g. 1704067200 for 2024-01-01T00:00:00Z",
  ),
  period_end: z.number().describe(
    "Unix timestamp (seconds) for the end of the quarter to reconcile, e.g. 1711929599 for 2024-03-31T23:59:59Z",
  ),
  reporting_currency: z.string().max(1024).describe(
    "ISO 4217 lowercase currency code for normalization of all tax amounts into a single reporting currency, e.g. 'usd' or 'eur'",
  ),
  jurisdiction: z.string().max(1024).nullable().optional().default(null).describe(
    "ISO 3166-1 alpha-2 country code to filter results to a single jurisdiction, e.g. 'DE' for Germany. When omitted, all active registrations are included.",
  ),
  invoice_status: z.string().max(1024).optional().default("paid").describe(
    "Invoice status to include in reconciliation: 'paid', 'open', or 'void'. Defaults to 'paid' for confirmed tax revenue only.",
  ),
  limit: z.number().optional().default(100).describe(
    "Number of records to fetch per page for list calls (1–100). Defaults to 100 for bulk reconciliation performance.",
  ),
}).strict();

export type QuarterlyTaxReconciliationParams = z.infer<typeof QuarterlyTaxReconciliationInput>;
