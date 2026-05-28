import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsCloudWatchProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { GetLogEventsInput } from "./schema.js";
import { getLogEventsHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsCloudWatchProvider> = {
  name: meta.name,
  description: meta.description,
  schema: GetLogEventsInput,
  handler: getLogEventsHandler as ToolModule<unknown, AwsCloudWatchProvider>["handler"],
};
