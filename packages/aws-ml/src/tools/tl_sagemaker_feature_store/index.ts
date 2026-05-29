import type { ToolModule } from "@hugr/kernel/tool";
import type { SageMakerProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { SagemakerFeatureStoreInput } from "./schema.js";
import { sagemakerFeatureStoreHandler } from "./handler.js";

export const tool: ToolModule<unknown, SageMakerProvider> = {
  name: meta.name,
  description: meta.description,
  schema: SagemakerFeatureStoreInput,
  handler: sagemakerFeatureStoreHandler as ToolModule<unknown, SageMakerProvider>["handler"],
};
