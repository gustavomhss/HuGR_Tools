// Auto-generated meta (or humanized name fallback).
// One file per tool — feeds ToolModule.name + .description.

export const meta = {
  name: "stripe_treasury_outbound_failure_analysis" as const,
  description: `Analyzes failed Treasury OutboundPayments for a given FinancialAccount. Lists all returned/canceled/failed outbound payments, classifies failures by return code, drills into the most recent failure for root-cause detail, and reconstructs the FinancialAccount balance at failure batch time from transaction_entries (DERIVED_DATA). Designed for embedded finance engineers triaging why outbound payments are failing.`,
};
