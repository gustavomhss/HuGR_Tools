import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsManagementProvider } from "../../adapter/client.js";
import type { ServiceCatalogPortfolioParams } from "./schema.js";
import { noDataError } from "../../formatter/errors.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../formatter/output.js";
import {
  ListPortfoliosCommand,
  SearchProductsAsAdminCommand,
} from "@aws-sdk/client-service-catalog";

export const serviceCatalogPortfolioHandler = async (rawParams: ServiceCatalogPortfolioParams, ctx: ToolContext<AwsManagementProvider>): Promise<ToolResult> => {
  const params = rawParams;
  const sections: string[] = [];

  if (params.portfolio_id) {
    // List products in a specific portfolio
    const productsResp = await ctx.provider.servicecatalog.send(
      new SearchProductsAsAdminCommand({
        PortfolioId: params.portfolio_id,
        PageSize: params.limit ?? 20,
      }),
    );

    const products = productsResp.ProductViewDetails ?? [];
    if (products.length === 0) {
      throw noDataError("products", `portfolio ${params.portfolio_id}`);
    }

    sections.push(`## Portfolio Products: ${sanitizeForOutput(params.portfolio_id)} (${products.length})`);
    sections.push("");

    // Product type distribution
    const typeCounts: Record<string, number> = {};
    for (const p of products) {
      const type = p.ProductViewSummary?.Type ?? "CLOUD_FORMATION_TEMPLATE";
      typeCounts[type] = (typeCounts[type] ?? 0) + 1;
    }

    sections.push("Product Type Distribution:");
    for (const [type, count] of Object.entries(typeCounts).sort((a, b) => b[1] - a[1])) {
      sections.push(`  ${type}: ${count}`);
    }
    sections.push("");

    const headers = ["Name", "Id", "Type", "Owner", "Distributor"];
    const rows = products.map((p) => {
      const pv = p.ProductViewSummary;
      return {
        Name: sanitizeForOutput(pv?.Name ?? ""),
        Id: sanitizeForOutput(pv?.ProductId ?? ""),
        Type: sanitizeForOutput(pv?.Type ?? ""),
        Owner: sanitizeForOutput(pv?.Owner ?? ""),
        Distributor: sanitizeForOutput(pv?.Distributor ?? ""),
      };
    });

    sections.push(formatCSV(headers, rows));
  } else {
    // List all portfolios
    const listResp = await ctx.provider.servicecatalog.send(
      new ListPortfoliosCommand({ PageSize: params.limit ?? 20 }),
    );

    const portfolios = listResp.PortfolioDetails ?? [];
    if (portfolios.length === 0) {
      throw noDataError("portfolios", "this account/region");
    }

    sections.push(`## Service Catalog Portfolios (${portfolios.length})`);
    sections.push("");

    const maxResults = getMaxResults("concise");
    const shown = portfolios.slice(0, maxResults);

    const headers = ["Name", "Id", "Provider", "Created", "Description"];
    const rows = shown.map((p) => ({
      Name: sanitizeForOutput(p.DisplayName ?? ""),
      Id: sanitizeForOutput(p.Id ?? ""),
      Provider: sanitizeForOutput(p.ProviderName ?? ""),
      Created: sanitizeForOutput(p.CreatedTime?.toISOString().slice(0, 10) ?? ""),
      Description: sanitizeForOutput((p.Description ?? "").slice(0, 60)),
    }));

    sections.push(formatCSV(headers, rows));
  }

  const content = sections.join("\n");
  const budget = getTokenBudget("concise");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, 1, 1, 0);

  const hints: string[] = [
    ...(params.portfolio_id
      ? ["Use tl_stack_inventory to see deployed stacks from these products"]
      : ["Use portfolio_id parameter to list products in a specific portfolio"]),
    "Use tl_trusted_advisor_checks for broader AWS health assessment",
  ];

  return { content: trimmed, hints, pagination };
};
