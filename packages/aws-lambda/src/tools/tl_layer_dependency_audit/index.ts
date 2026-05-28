import type { ToolModule } from "@hugr/kernel/tool";
import type { LambdaClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { LayerDependencyAuditInput } from "./schema.js";
import { layerDependencyAuditHandler } from "./handler.js";

export const tool: ToolModule<unknown, LambdaClient> = {
  name: meta.name,
  description: meta.description,
  schema: LayerDependencyAuditInput,
  handler: layerDependencyAuditHandler as ToolModule<unknown, LambdaClient>["handler"],
};
