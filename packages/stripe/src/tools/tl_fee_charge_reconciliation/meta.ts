// Auto-generated meta (or humanized name fallback).
// One file per tool — feeds ToolModule.name + .description.

export const meta = {
  name: "stripe_fee_charge_reconciliation" as const,
  description: `Reconciles ApplicationFee records against Charges for a date range, surfaces fee-to-charge gaps via client-side join, computes net platform fee revenue, and provides dual-mode output: engineering gap analysis (charge correlation + refund inspection) and finance daily revenue summary.`,
};
