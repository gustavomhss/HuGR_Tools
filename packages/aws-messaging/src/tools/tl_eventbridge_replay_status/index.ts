import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsMessagingProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { EventbridgeReplayStatusInput } from "./schema.js";
import { eventbridgeReplayStatusHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsMessagingProvider> = {
  name: meta.name,
  description: meta.description,
  schema: EventbridgeReplayStatusInput,
  handler: eventbridgeReplayStatusHandler as ToolModule<unknown, AwsMessagingProvider>["handler"],
};
