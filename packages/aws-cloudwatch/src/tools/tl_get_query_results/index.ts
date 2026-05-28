import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsCloudWatchProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { GetQueryResultsInput } from "./schema.js";
import { getQueryResultsHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsCloudWatchProvider> = {
  name: meta.name,
  description: meta.description,
  schema: GetQueryResultsInput,
  handler: getQueryResultsHandler as ToolModule<unknown, AwsCloudWatchProvider>["handler"],
};
