import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsStreamingProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { MqBrokerHealthInput } from "./schema.js";
import { mqBrokerHealthHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsStreamingProvider> = {
  name: meta.name,
  description: meta.description,
  schema: MqBrokerHealthInput,
  handler: mqBrokerHealthHandler as ToolModule<unknown, AwsStreamingProvider>["handler"],
};
