import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsManagementProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { ServiceCatalogPortfolioInput } from "./schema.js";
import { serviceCatalogPortfolioHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsManagementProvider> = {
  name: meta.name,
  description: meta.description,
  schema: ServiceCatalogPortfolioInput,
  handler: serviceCatalogPortfolioHandler as ToolModule<unknown, AwsManagementProvider>["handler"],
};
