import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsMessagingProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { EventRuleCoverageInput } from "./schema.js";
import { eventRuleCoverageHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsMessagingProvider> = {
  name: meta.name,
  description: meta.description,
  schema: EventRuleCoverageInput,
  handler: eventRuleCoverageHandler as ToolModule<unknown, AwsMessagingProvider>["handler"],
};
