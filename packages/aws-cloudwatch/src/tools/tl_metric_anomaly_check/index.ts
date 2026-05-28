import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsCloudWatchProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { MetricAnomalyCheckInput } from "./schema.js";
import { metricAnomalyCheckHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsCloudWatchProvider> = {
  name: meta.name,
  description: meta.description,
  schema: MetricAnomalyCheckInput,
  handler: metricAnomalyCheckHandler as ToolModule<unknown, AwsCloudWatchProvider>["handler"],
};
