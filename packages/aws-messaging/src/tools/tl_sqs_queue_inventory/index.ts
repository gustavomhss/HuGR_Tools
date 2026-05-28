import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsMessagingProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { SqsQueueInventoryInput } from "./schema.js";
import { sqsQueueInventoryHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsMessagingProvider> = {
  name: meta.name,
  description: meta.description,
  schema: SqsQueueInventoryInput,
  handler: sqsQueueInventoryHandler as ToolModule<unknown, AwsMessagingProvider>["handler"],
};
