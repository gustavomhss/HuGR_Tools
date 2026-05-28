// Auto-generated meta (or humanized name fallback).
// One file per tool — feeds ToolModule.name + .description.

export const meta = {
  name: "stripe_treasury_provisioning_check" as const,
  description: `Validates all 5 Treasury FinancialAccount provisioning prerequisites for a connected account: Treasury capability activation, bank account verification via Financial Connections, FinancialAccount active status, InboundTransfer flow enablement, and OutboundPayment flow enablement. Prevents costly half-provisioned states by surfacing all gate failures before provisioning begins.`,
};
