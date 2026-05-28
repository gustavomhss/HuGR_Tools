import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsCloudWatchProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { GetMetricDataInput } from "./schema.js";
import { getMetricDataHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsCloudWatchProvider> = {
  name: meta.name,
  description: meta.description,
  schema: GetMetricDataInput,
  handler: getMetricDataHandler as ToolModule<unknown, AwsCloudWatchProvider>["handler"],
};
