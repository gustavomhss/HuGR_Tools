import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsMessagingProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { MessageDeliveryHealthInput } from "./schema.js";
import { messageDeliveryHealthHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsMessagingProvider> = {
  name: meta.name,
  description: meta.description,
  schema: MessageDeliveryHealthInput,
  handler: messageDeliveryHealthHandler as ToolModule<unknown, AwsMessagingProvider>["handler"],
};
