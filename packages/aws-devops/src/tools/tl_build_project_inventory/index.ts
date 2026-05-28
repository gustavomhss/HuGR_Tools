import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsDevopsProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { BuildProjectInventoryInput } from "./schema.js";
import { buildProjectInventoryHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsDevopsProvider> = {
  name: meta.name,
  description: meta.description,
  schema: BuildProjectInventoryInput,
  handler: buildProjectInventoryHandler as ToolModule<unknown, AwsDevopsProvider>["handler"],
};
