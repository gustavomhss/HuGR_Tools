import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsCloudWatchProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { GetMetricStatisticsInput } from "./schema.js";
import { getMetricStatisticsHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsCloudWatchProvider> = {
  name: meta.name,
  description: meta.description,
  schema: GetMetricStatisticsInput,
  handler: getMetricStatisticsHandler as ToolModule<unknown, AwsCloudWatchProvider>["handler"],
};
