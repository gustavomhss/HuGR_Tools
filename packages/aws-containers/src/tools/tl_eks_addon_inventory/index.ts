import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsContainersProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { EksAddonInventoryInput } from "./schema.js";
import { eksAddonInventoryHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsContainersProvider> = {
  name: meta.name,
  description: meta.description,
  schema: EksAddonInventoryInput,
  handler: eksAddonInventoryHandler as ToolModule<unknown, AwsContainersProvider>["handler"],
};
