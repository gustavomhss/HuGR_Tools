// Auto-generated meta (or humanized name fallback).
// One file per tool — feeds ToolModule.name + .description.

export const meta = {
  name: "stripe_terminal_eod_reconciliation" as const,
  description: `Reconciles Terminal readers, PaymentIntents, and Charges for end-of-day settlement. Computes the Stripe-side total for a location and date, compares it against the POS register total, identifies unresolved PaymentIntents and orphaned charges, and surfaces discrepancies for the store manager to resolve before register close.`,
};
