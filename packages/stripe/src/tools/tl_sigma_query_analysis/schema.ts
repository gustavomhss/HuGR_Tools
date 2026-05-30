import { z } from "zod";

export const SigmaQueryAnalysisInput = z.object({
  report_type_id: z
    .string().max(1024)
    .describe(
      "Stripe reporting schema identifier whose column list will be surfaced for SQL authoring (e.g., 'sigma.payments.charges_and_refunds.1'). Must exactly match a valid Stripe report type ID.",
    ),
  scheduled_query_run_id: z
    .string().max(1024)
    .optional()
    .describe(
      "ID of a specific prior Sigma scheduled query run to retrieve as a SQL template. If omitted, the most recent run from the list is used.",
    ),
  report_run_id: z
    .string().max(1024)
    .optional()
    .describe(
      "Reporting report run ID to check completion status and download URL. If omitted, run completion check is skipped.",
    ),
  limit: z
    .number()
    .optional()
    .default(10)
    .describe(
      "Maximum number of recent Sigma scheduled query runs to retrieve for template discovery.",
    ),
}).strict();

export type SigmaQueryAnalysisParams = z.infer<typeof SigmaQueryAnalysisInput>;
