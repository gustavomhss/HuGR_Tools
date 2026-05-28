import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsStreamingProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { MskBrokerStatusInput } from "./schema.js";
import { mskBrokerStatusHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsStreamingProvider> = {
  name: meta.name,
  description: meta.description,
  schema: MskBrokerStatusInput,
  handler: mskBrokerStatusHandler as ToolModule<unknown, AwsStreamingProvider>["handler"],
};
