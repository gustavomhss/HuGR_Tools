// Auto-generated meta (or humanized name fallback).
// One file per tool — feeds ToolModule.name + .description.

export const meta = {
  name: "stripe_payment_decline_triage" as const,
  description: `Traces Customer → CheckoutSession → PaymentIntent to extract last_payment_error.code and decline_code for billing support decline root-cause categorisation during P1 escalations.`,
};
