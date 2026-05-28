// Auto-distributed from src/tools/descriptions.ts on 2026-05-28.
// One file per tool — eliminates the 1016-LOC god-dict; see docs/architecture/MIGRATION_PLAYBOOK.md.

export const meta = {
  name: "cf_billing_cost_analysis" as const,
  description: `Analyzes Cloudflare billing: subscriptions, rate plans, and pay-as-you-go usage for cost optimization.

USE this tool when:
- Reviewing account billing and subscription costs
- Analyzing pay-as-you-go usage patterns
- Preparing cost optimization recommendations

DO NOT USE when:
- Checking AI Gateway cost spikes (use cf_gateway_operations_audit)

TRIGGER PATTERNS: "billing", "cost analysis", "subscription", "usage costs", "rate plan"`,
};
