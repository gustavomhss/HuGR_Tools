// Auto-generated meta (or humanized name fallback).
// One file per tool — feeds ToolModule.name + .description.

export const meta = {
  name: "stripe_dispute_portfolio_review" as const,
  description: `Monthly dispute portfolio review for dispute_resolution_specialist. Retrieves all Issuing disputes, computes deadline proximity derived from created timestamps (no native deadline field in Stripe API), and derives financial recovery metrics including win-rate, total recovered vs forfeited from linked transaction amounts.`,
};
