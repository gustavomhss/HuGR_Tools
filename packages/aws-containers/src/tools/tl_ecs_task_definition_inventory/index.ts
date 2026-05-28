import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsContainersProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { EcsTaskDefinitionInventoryInput } from "./schema.js";
import { ecsTaskDefinitionInventoryHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsContainersProvider> = {
  name: meta.name,
  description: meta.description,
  schema: EcsTaskDefinitionInventoryInput,
  handler: ecsTaskDefinitionInventoryHandler as ToolModule<unknown, AwsContainersProvider>["handler"],
};
