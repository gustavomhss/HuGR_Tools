import { z } from "zod";
import { ddFields, edgeFields, windowFields } from "../../incident/inputs.js";

export const DEFAULT_BILLING_PATHS = ["/billing", "/checkout", "/payment", "/api/billing", "/api/payments", "/account/billing"];

export const CancellationSpikeAnalysisInput = z
  .object({
    ...windowFields,
    ...edgeFields(DEFAULT_BILLING_PATHS),
    ...ddFields,
    plan_price_ids: z.array(z.string().max(255)).max(50).optional().describe("Only count subscriptions containing one of these Price IDs."),
    currency: z.string().length(3).optional().describe("Report MRR in this currency (others listed separately, no FX). Default: dominant currency."),
    // Deprecated v1 parameters (still accepted; mapped in handler.ts).
    window_start: z.number().int().positive().optional().describe("DEPRECATED (v1): window start, epoch SECONDS. Prefer window_end + window_hours."),
    limit: z.number().optional().describe("DEPRECATED (v1): ignored — the tool pages Stripe itself (max_pages)."),
    plan_id: z.string().max(1024).optional().describe("DEPRECATED (v1): Stripe Price ID; same as plan_price_ids: [plan_id]."),
    thresholds: z
      .object({
        spike_ratio: z.number().positive().default(2).describe("Window/baseline cancellation-rate ratio that counts as a spike."),
        onset_z: z.number().positive().default(3).describe("z-score a bucket must exceed to mark onset."),
        involuntary_share: z.number().min(0).max(1).default(0.5).describe("Involuntary share above which churn is 'involuntary-driven'."),
        edge_overlap: z.number().min(0).max(1).default(0.6).describe("Infra-linked share of involuntary churn above which it is 'infra-driven'."),
        min_lift: z.number().positive().default(1.5).describe("Minimum lift for the infra join to count."),
      })
      .prefault({}),
  })
  .strict();

export type CancellationSpikeAnalysisParams = z.infer<typeof CancellationSpikeAnalysisInput>;
