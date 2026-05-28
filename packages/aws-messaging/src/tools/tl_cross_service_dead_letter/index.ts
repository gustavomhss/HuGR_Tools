import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsMessagingProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { CrossServiceDeadLetterInput } from "./schema.js";
import { crossServiceDeadLetterHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsMessagingProvider> = {
  name: meta.name,
  description: meta.description,
  schema: CrossServiceDeadLetterInput,
  handler: crossServiceDeadLetterHandler as ToolModule<unknown, AwsMessagingProvider>["handler"],
};
