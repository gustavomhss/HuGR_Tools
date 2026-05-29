import type { ToolModule } from "@hugr/kernel/tool";
import type { LambdaProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { LayerVersionInventoryInput } from "./schema.js";
import { layerVersionInventoryHandler } from "./handler.js";

export const tool: ToolModule<unknown, LambdaProvider> = {
  name: meta.name,
  description: meta.description,
  schema: LayerVersionInventoryInput,
  handler: layerVersionInventoryHandler as ToolModule<unknown, LambdaProvider>["handler"],
};
