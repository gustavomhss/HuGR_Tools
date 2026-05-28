// Auto-generated meta (or humanized name fallback).
// One file per tool — feeds ToolModule.name + .description.

export const meta = {
  name: "stripe_payment_failure_triage" as const,
  description: `Correlates recent charge failures, stuck PaymentIntents, and PaymentMethod scope to surface failure root-cause categories in a single triage call. Aggregates failure_code frequency from Charges, counts stuck PaymentIntents by status, and identifies the affected PaymentMethod type — reducing P1 checkout conversion drop investigation from 15 minutes to under 60 seconds.`,
};
