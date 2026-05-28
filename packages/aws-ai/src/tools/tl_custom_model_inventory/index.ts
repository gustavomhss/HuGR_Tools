import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsAiProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { CustomModelInventoryInput } from "./schema.js";
import { customModelInventoryHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsAiProvider> = {
  name: meta.name,
  description: meta.description,
  schema: CustomModelInventoryInput,
  handler: customModelInventoryHandler as ToolModule<unknown, AwsAiProvider>["handler"],
};
