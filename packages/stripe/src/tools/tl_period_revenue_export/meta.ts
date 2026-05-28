// Auto-generated meta (or humanized name fallback).
// One file per tool — feeds ToolModule.name + .description.

export const meta = {
  name: "stripe_period_revenue_export" as const,
  description: `Exports period billing data (invoices and credit notes) for finance AR workflows. In reconciliation mode, computes net revenue by joining Invoice and CreditNote records for a given date range. In tax audit mode, additionally resolves applied tax rates for period tax reporting. Eliminates the manual join between Invoice and CreditNote that has no native Stripe API equivalent.`,
};
