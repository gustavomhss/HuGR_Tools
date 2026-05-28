import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsStreamingProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { MskTopicConfigInput } from "./schema.js";
import { mskTopicConfigHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsStreamingProvider> = {
  name: meta.name,
  description: meta.description,
  schema: MskTopicConfigInput,
  handler: mskTopicConfigHandler as ToolModule<unknown, AwsStreamingProvider>["handler"],
};
