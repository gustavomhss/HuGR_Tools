import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsAiProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { ProvisionedThroughputStatusInput } from "./schema.js";
import { provisionedThroughputStatusHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsAiProvider> = {
  name: meta.name,
  description: meta.description,
  schema: ProvisionedThroughputStatusInput,
  handler: provisionedThroughputStatusHandler as ToolModule<unknown, AwsAiProvider>["handler"],
};
