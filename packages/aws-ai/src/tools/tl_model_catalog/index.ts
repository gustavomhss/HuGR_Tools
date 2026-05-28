import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsAiProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { ModelCatalogInput } from "./schema.js";
import { modelCatalogHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsAiProvider> = {
  name: meta.name,
  description: meta.description,
  schema: ModelCatalogInput,
  handler: modelCatalogHandler as ToolModule<unknown, AwsAiProvider>["handler"],
};
