import type { ToolModule } from "@hugr/kernel/tool";
import type { LambdaClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { LayerVersionInventoryInput } from "./schema.js";
import { layerVersionInventoryHandler } from "./handler.js";

export const tool: ToolModule<unknown, LambdaClient> = {
  name: meta.name,
  description: meta.description,
  schema: LayerVersionInventoryInput,
  handler: layerVersionInventoryHandler as ToolModule<unknown, LambdaClient>["handler"],
};
