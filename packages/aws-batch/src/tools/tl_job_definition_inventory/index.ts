import type { ToolModule } from "@hugr/kernel/tool";
import type { BatchProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { JobDefinitionInventoryInput } from "./schema.js";
import { jobDefinitionInventoryHandler } from "./handler.js";

export const tool: ToolModule<unknown, BatchProvider> = {
  name: meta.name,
  description: meta.description,
  schema: JobDefinitionInventoryInput,
  handler: jobDefinitionInventoryHandler as ToolModule<unknown, BatchProvider>["handler"],
};
