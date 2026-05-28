import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsMessagingProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { EventbridgeBusOverviewInput } from "./schema.js";
import { eventbridgeBusOverviewHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsMessagingProvider> = {
  name: meta.name,
  description: meta.description,
  schema: EventbridgeBusOverviewInput,
  handler: eventbridgeBusOverviewHandler as ToolModule<unknown, AwsMessagingProvider>["handler"],
};
