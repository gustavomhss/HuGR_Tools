import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsMessagingProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { SqsConsumerHealthInput } from "./schema.js";
import { sqsConsumerHealthHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsMessagingProvider> = {
  name: meta.name,
  description: meta.description,
  schema: SqsConsumerHealthInput,
  handler: sqsConsumerHealthHandler as ToolModule<unknown, AwsMessagingProvider>["handler"],
};
