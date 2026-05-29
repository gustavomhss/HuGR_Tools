import type { ToolModule } from "@hugr/kernel/tool";
import type { LambdaProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { LayerDependencyAuditInput } from "./schema.js";
import { layerDependencyAuditHandler } from "./handler.js";

export const tool: ToolModule<unknown, LambdaProvider> = {
  name: meta.name,
  description: meta.description,
  schema: LayerDependencyAuditInput,
  handler: layerDependencyAuditHandler as ToolModule<unknown, LambdaProvider>["handler"],
};
