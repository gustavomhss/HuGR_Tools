import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsStreamingProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { KinesisConsumerStatusInput } from "./schema.js";
import { kinesisConsumerStatusHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsStreamingProvider> = {
  name: meta.name,
  description: meta.description,
  schema: KinesisConsumerStatusInput,
  handler: kinesisConsumerStatusHandler as ToolModule<unknown, AwsStreamingProvider>["handler"],
};
