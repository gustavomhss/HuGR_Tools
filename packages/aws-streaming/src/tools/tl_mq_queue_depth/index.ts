import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsStreamingProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { MqQueueDepthInput } from "./schema.js";
import { mqQueueDepthHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsStreamingProvider> = {
  name: meta.name,
  description: meta.description,
  schema: MqQueueDepthInput,
  handler: mqQueueDepthHandler as ToolModule<unknown, AwsStreamingProvider>["handler"],
};
