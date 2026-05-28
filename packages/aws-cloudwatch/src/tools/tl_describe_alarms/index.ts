import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsCloudWatchProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { DescribeAlarmsInput } from "./schema.js";
import { describeAlarmsHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsCloudWatchProvider> = {
  name: meta.name,
  description: meta.description,
  schema: DescribeAlarmsInput,
  handler: describeAlarmsHandler as ToolModule<unknown, AwsCloudWatchProvider>["handler"],
};
