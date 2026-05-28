import type { ToolModule } from "@hugr/kernel/tool";
import type { SageMakerClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { SagemakerModelInventoryInput } from "./schema.js";
import { sagemakerModelInventoryHandler } from "./handler.js";

export const tool: ToolModule<unknown, SageMakerClient> = {
  name: meta.name,
  description: meta.description,
  schema: SagemakerModelInventoryInput,
  handler: sagemakerModelInventoryHandler as ToolModule<unknown, SageMakerClient>["handler"],
};
