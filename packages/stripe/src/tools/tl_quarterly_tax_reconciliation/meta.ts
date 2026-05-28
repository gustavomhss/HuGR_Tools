// Auto-generated meta (or humanized name fallback).
// One file per tool — feeds ToolModule.name + .description.

export const meta = {
  name: "stripe_quarterly_tax_reconciliation" as const,
  description: `Reconcile quarterly VAT and tax transactions against invoice tax totals with customer VAT ID verification for a given period. Cross-references active Tax registrations, Tax rate configurations, and Invoice-derived tax amounts across jurisdictions with multi-currency normalization via exchange rates. Produces a period-level tax filing data package identifying matched registrations, zero-activity registrations, and unregistered jurisdictions with tax activity.`,
};
