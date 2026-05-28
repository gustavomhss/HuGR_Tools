import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsMessagingProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { QueueDepthMonitorInput } from "./schema.js";
import { queueDepthMonitorHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsMessagingProvider> = {
  name: meta.name,
  description: meta.description,
  schema: QueueDepthMonitorInput,
  handler: queueDepthMonitorHandler as ToolModule<unknown, AwsMessagingProvider>["handler"],
};
