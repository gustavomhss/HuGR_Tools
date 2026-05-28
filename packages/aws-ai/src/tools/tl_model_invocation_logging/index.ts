import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsAiProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { ModelInvocationLoggingInput } from "./schema.js";
import { modelInvocationLoggingHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsAiProvider> = {
  name: meta.name,
  description: meta.description,
  schema: ModelInvocationLoggingInput,
  handler: modelInvocationLoggingHandler as ToolModule<unknown, AwsAiProvider>["handler"],
};
