import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsMessagingProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { TopicSubscriptionAuditInput } from "./schema.js";
import { topicSubscriptionAuditHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsMessagingProvider> = {
  name: meta.name,
  description: meta.description,
  schema: TopicSubscriptionAuditInput,
  handler: topicSubscriptionAuditHandler as ToolModule<unknown, AwsMessagingProvider>["handler"],
};
