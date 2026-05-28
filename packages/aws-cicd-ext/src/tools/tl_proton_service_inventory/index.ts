import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsCicdExtProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { ProtonServiceInventoryInput } from "./schema.js";
import { protonServiceInventoryHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsCicdExtProvider> = {
  name: meta.name,
  description: meta.description,
  schema: ProtonServiceInventoryInput,
  handler: protonServiceInventoryHandler as ToolModule<unknown, AwsCicdExtProvider>["handler"],
};
