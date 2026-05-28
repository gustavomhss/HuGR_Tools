// Auto-generated meta (or humanized name fallback).
// One file per tool — feeds ToolModule.name + .description.

export const meta = {
  name: "stripe_shipping_rate_dependency_audit" as const,
  description: `Audits which PaymentLinks depend on each ShippingRate by performing a full O(N) inspection of all payment links and their shipping_options. Produces a rate-to-link dependency manifest with orphaned reference detection to guide safe seasonal carrier rate updates.`,
};
