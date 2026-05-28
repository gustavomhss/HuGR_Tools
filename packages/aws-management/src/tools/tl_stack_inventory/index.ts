import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsManagementProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { StackInventoryInput } from "./schema.js";
import { stackInventoryHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsManagementProvider> = {
  name: meta.name,
  description: meta.description,
  schema: StackInventoryInput,
  handler: stackInventoryHandler as ToolModule<unknown, AwsManagementProvider>["handler"],
};
