import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsCloudWatchProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { ListMetricsInput } from "./schema.js";
import { listMetricsHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsCloudWatchProvider> = {
  name: meta.name,
  description: meta.description,
  schema: ListMetricsInput,
  handler: listMetricsHandler as ToolModule<unknown, AwsCloudWatchProvider>["handler"],
};
