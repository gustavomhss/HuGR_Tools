import { z } from "zod";

export const DisputePortfolioReviewInput = z
  .object({
    history_days: z.number().int().min(30).max(730).default(180).describe("Look-back for your own win-rate history (closed disputes). Default 180."),
    recent_days: z.number().int().min(3).max(90).default(30).describe("Recent window for dispute-intake onset vs the older history baseline. Default 30."),
    window_end: z.number().int().positive().optional().describe("End of analysis, epoch SECONDS. Default now."),
    max_pages: z.number().int().min(1).max(50).default(10).describe("Max dispute list pages (100 each). Default 10."),
    economics: z
      .object({
        counter_fee_cents: z.number().int().min(0).default(1500).describe("Fee Stripe charges to counter a dispute (minor units). Default 1500."),
        counter_fee_refunded_on_win: z.boolean().default(true).describe("Whether the counter fee is returned when you win. Default true."),
        effort_cost_cents: z.number().int().min(0).default(2500).describe("Internal cost to assemble evidence per dispute. Default 2500."),
        min_hours_to_respond: z.number().min(0).default(4).describe("Below this many hours before due_by, fighting is marked infeasible. Default 4."),
      })
      .prefault({}),
    // Deprecated v1 parameters (still accepted; mapped in handler.ts).
    status: z.string().max(256).nullable().optional().describe("DEPRECATED (v1): ignored — the review always covers open and closed disputes."),
    limit: z.number().optional().describe("DEPRECATED (v1): ignored — the tool pages Stripe itself (max_pages)."),
    created_gte: z.number().nullable().optional().describe("DEPRECATED (v1): epoch SECONDS; sets the history look-back start (history_days)."),
    created_lte: z.number().nullable().optional().describe("DEPRECATED (v1): epoch SECONDS; same as window_end."),
    prior_strength: z.number().min(0).max(50).default(5).describe("Beta prior strength k: reason win-rate = (wins + k·global)/(n + k). Default 5."),
    cf_zone_tag: z.string().min(8).max(64).optional().describe("Cloudflare zone tag: checks edge 5xx at charge time for duplicate/product_not_received disputes."),
    cf_paths: z.array(z.string().max(256)).max(20).default(["/checkout", "/pay", "/api/payments", "/api/orders"]).describe("Checkout path prefixes for the edge check."),
    dd_metric_query: z.string().max(1000).optional().describe("Datadog metric for checkout/payment errors, checked around charge time."),
    edge_check_max: z.number().int().min(0).max(25).default(10).describe("Max disputes (by amount) to run edge/app checks for. Default 10."),
    edge_min_error_rate: z.number().min(0).max(1).default(0.05).describe("Edge 5xx rate near the charge that counts as 'customer saw an error'. Default 0.05."),
  })
  .strict();

export type DisputePortfolioReviewParams = z.infer<typeof DisputePortfolioReviewInput>;
