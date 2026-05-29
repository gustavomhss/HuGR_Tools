import type { ToolModule } from "@hugr/kernel/tool";
import type { DynamoDBProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { TableCostOptimizerInput } from "./schema.js";
import { tableCostOptimizerHandler } from "./handler.js";

export const tool: ToolModule<unknown, DynamoDBProvider> = {
  name: meta.name,
  description: meta.description,
  schema: TableCostOptimizerInput,
  handler: tableCostOptimizerHandler as ToolModule<unknown, DynamoDBProvider>["handler"],
};
