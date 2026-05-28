import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsCostProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { CostAnomalyDetectionInput } from "./schema.js";
import { costAnomalyDetectionHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsCostProvider> = {
  name: meta.name,
  description: meta.description,
  schema: CostAnomalyDetectionInput,
  handler: costAnomalyDetectionHandler as ToolModule<unknown, AwsCostProvider>["handler"],
};
