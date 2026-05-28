import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsMessagingProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { SfnExecutionTimelineInput } from "./schema.js";
import { sfnExecutionTimelineHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsMessagingProvider> = {
  name: meta.name,
  description: meta.description,
  schema: SfnExecutionTimelineInput,
  handler: sfnExecutionTimelineHandler as ToolModule<unknown, AwsMessagingProvider>["handler"],
};
