import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsMessagingProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { SnsTopicInventoryInput } from "./schema.js";
import { snsTopicInventoryHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsMessagingProvider> = {
  name: meta.name,
  description: meta.description,
  schema: SnsTopicInventoryInput,
  handler: snsTopicInventoryHandler as ToolModule<unknown, AwsMessagingProvider>["handler"],
};
