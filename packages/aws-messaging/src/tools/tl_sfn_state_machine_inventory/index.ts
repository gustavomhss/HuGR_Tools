import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsMessagingProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { SfnStateMachineInventoryInput } from "./schema.js";
import { sfnStateMachineInventoryHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsMessagingProvider> = {
  name: meta.name,
  description: meta.description,
  schema: SfnStateMachineInventoryInput,
  handler: sfnStateMachineInventoryHandler as ToolModule<unknown, AwsMessagingProvider>["handler"],
};
