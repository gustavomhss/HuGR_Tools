import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsCostProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { CostForecastInput } from "./schema.js";
import { costForecastHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsCostProvider> = {
  name: meta.name,
  description: meta.description,
  schema: CostForecastInput,
  handler: costForecastHandler as ToolModule<unknown, AwsCostProvider>["handler"],
};
