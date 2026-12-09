import { z } from "zod";
import { ddFields, edgeFields, windowFields } from "../../incident/inputs.js";

export const CHECKOUT_PATHS = ["/checkout", "/pay", "/api/checkout", "/api/payments", "/api/orders", "/order"];

export const OpsChargeRefundResolverInput = z
  .object({
    ...windowFields,
    ...edgeFields(CHECKOUT_PATHS),
    ...ddFields,
    window_hours: z.number().positive().max(720).default(48).describe("Analysis window length in hours. Default 48."),
    bucket_minutes: z.number().int().min(1).max(1440).default(5).describe("Bucket size for joins. Default 5."),
    customer_id: z.string().max(255).optional().describe("Restrict to one customer (support case mode)."),
    charge_id: z.string().max(255).optional().describe("Focus the answer on the cluster containing this charge."),
    duplicate_window_sec: z.number().int().min(5).max(86400).default(600).describe("Same payer + amount within this many seconds = duplicate candidate. Default 600."),
    double_submit_sec: z.number().int().min(1).max(120).default(10).describe("Gap below which a duplicate is a UI double-submit. Default 10."),
    order_metadata_key: z.string().max(100).optional().describe("Charge metadata key holding your order id (e.g. order_id); enables 'paid but no order' detection."),
    refund_lookback_days: z.number().min(1).max(60).default(14).describe("How far back to scan refunds for stuck/failed states. Default 14."),
    refund_stuck_hours: z.number().positive().default(72).describe("A refund pending longer than this is 'stuck'. Default 72."),
    dispute_probability: z.number().min(0).max(1).default(0.15).describe("Prior P(customer disputes an unrefunded duplicate). Default 0.15."),
    dispute_fee_cents: z.number().int().min(0).default(1500).describe("Dispute fee for the exposure estimate. Default 1500."),
    // Deprecated v1 parameters (still accepted; mapped in handler.ts).
    mode: z.enum(["duplicate_charge", "refund_stuck"]).optional().describe("DEPRECATED (v1): ignored — duplicates, stuck refunds and paid-but-no-order are always evaluated together."),
    created_after: z.number().optional().describe("DEPRECATED (v1): epoch SECONDS; sets the window start (window_hours)."),
    created_before: z.number().optional().describe("DEPRECATED (v1): epoch SECONDS; same as window_end."),
    limit: z.number().optional().describe("DEPRECATED (v1): ignored — the tool pages Stripe itself (max_pages)."),
  })
  .strict();

export type OpsChargeRefundResolverParams = z.infer<typeof OpsChargeRefundResolverInput>;
