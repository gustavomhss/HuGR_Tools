import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsCostProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { ServiceCostTrendInput } from "./schema.js";
import { serviceCostTrendHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsCostProvider> = {
  name: meta.name,
  description: meta.description,
  schema: ServiceCostTrendInput,
  handler: serviceCostTrendHandler as ToolModule<unknown, AwsCostProvider>["handler"],
};
