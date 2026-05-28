// Auto-generated meta (or humanized name fallback).
// One file per tool — feeds ToolModule.name + .description.

export const meta = {
  name: "stripe_payment_3ds_diagnosis" as const,
  description: `Diagnoses PaymentIntents stuck in requires_action status by inspecting next_action.redirect_to_url structure, payment method 3DS capability, and sibling stuck intents for the same customer. Provides test-mode card reproduction guidance for integration engineers.`,
};
