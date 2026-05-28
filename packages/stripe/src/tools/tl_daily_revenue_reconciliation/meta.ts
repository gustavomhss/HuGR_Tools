// Auto-generated meta (or humanized name fallback).
// One file per tool — feeds ToolModule.name + .description.

export const meta = {
  name: "stripe_daily_revenue_reconciliation" as const,
  description: `Aggregates Stripe charges, refunds, and off-Stripe payment records for a specified date to compute daily net revenue by currency. Produces a reconciliation report with gap attribution for payment records not captured in Stripe charge data, addressing the absence of a native net revenue query endpoint.`,
};
