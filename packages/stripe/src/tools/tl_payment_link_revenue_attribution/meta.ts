// Auto-generated meta (or humanized name fallback).
// One file per tool — feeds ToolModule.name + .description.

export const meta = {
  name: "stripe_payment_link_revenue_attribution" as const,
  description: `Splits checkout revenue into PaymentLink-originated vs direct checkout sessions by joining on CheckoutSession.payment_link field. Produces a per-link revenue breakdown and direct checkout total for a specified date window. Unique capability: the attribution join is not natively supported by the Stripe API and is performed client-side.`,
};
