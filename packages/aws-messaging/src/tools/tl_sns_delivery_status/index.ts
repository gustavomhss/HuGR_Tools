import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsMessagingProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { SnsDeliveryStatusInput } from "./schema.js";
import { snsDeliveryStatusHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsMessagingProvider> = {
  name: meta.name,
  description: meta.description,
  schema: SnsDeliveryStatusInput,
  handler: snsDeliveryStatusHandler as ToolModule<unknown, AwsMessagingProvider>["handler"],
};
