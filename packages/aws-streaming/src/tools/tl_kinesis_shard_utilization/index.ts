import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsStreamingProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { KinesisShardUtilizationInput } from "./schema.js";
import { kinesisShardUtilizationHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsStreamingProvider> = {
  name: meta.name,
  description: meta.description,
  schema: KinesisShardUtilizationInput,
  handler: kinesisShardUtilizationHandler as ToolModule<unknown, AwsStreamingProvider>["handler"],
};
