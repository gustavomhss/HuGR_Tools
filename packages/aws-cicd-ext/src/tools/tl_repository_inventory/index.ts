import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsCicdExtProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { RepositoryInventoryInput } from "./schema.js";
import { repositoryInventoryHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsCicdExtProvider> = {
  name: meta.name,
  description: meta.description,
  schema: RepositoryInventoryInput,
  handler: repositoryInventoryHandler as ToolModule<unknown, AwsCicdExtProvider>["handler"],
};
