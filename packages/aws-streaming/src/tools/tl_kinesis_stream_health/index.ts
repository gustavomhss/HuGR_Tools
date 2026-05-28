import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsStreamingProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { KinesisStreamHealthInput } from "./schema.js";
import { kinesisStreamHealthHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsStreamingProvider> = {
  name: meta.name,
  description: meta.description,
  schema: KinesisStreamHealthInput,
  handler: kinesisStreamHealthHandler as ToolModule<unknown, AwsStreamingProvider>["handler"],
};
