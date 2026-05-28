import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsCloudWatchProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { FilterLogEventsInput } from "./schema.js";
import { filterLogEventsHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsCloudWatchProvider> = {
  name: meta.name,
  description: meta.description,
  schema: FilterLogEventsInput,
  handler: filterLogEventsHandler as ToolModule<unknown, AwsCloudWatchProvider>["handler"],
};
