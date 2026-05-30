import { z } from "zod";

export const ServiceCatalogPortfolioInput = z.object({
  portfolio_id: z.string().max(1024).optional().describe("Specific portfolio ID to inspect products (if omitted, lists all portfolios)"),
  limit: z.number().optional().default(20).describe("Max portfolios to return (default: 20)"),
});

export type ServiceCatalogPortfolioParams = z.infer<typeof ServiceCatalogPortfolioInput>;
