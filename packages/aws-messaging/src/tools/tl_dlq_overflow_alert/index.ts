import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsMessagingProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { DlqOverflowAlertInput } from "./schema.js";
import { dlqOverflowAlertHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsMessagingProvider> = {
  name: meta.name,
  description: meta.description,
  schema: DlqOverflowAlertInput,
  handler: dlqOverflowAlertHandler as ToolModule<unknown, AwsMessagingProvider>["handler"],
};
