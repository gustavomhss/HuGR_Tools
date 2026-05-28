import type { ToolModule } from "@hugr/kernel/tool";
import type { SageMakerClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { SagemakerFeatureStoreInput } from "./schema.js";
import { sagemakerFeatureStoreHandler } from "./handler.js";

export const tool: ToolModule<unknown, SageMakerClient> = {
  name: meta.name,
  description: meta.description,
  schema: SagemakerFeatureStoreInput,
  handler: sagemakerFeatureStoreHandler as ToolModule<unknown, SageMakerClient>["handler"],
};
