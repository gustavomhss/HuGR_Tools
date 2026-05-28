import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsCloudWatchProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { DescribeLogGroupsInput } from "./schema.js";
import { describeLogGroupsHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsCloudWatchProvider> = {
  name: meta.name,
  description: meta.description,
  schema: DescribeLogGroupsInput,
  handler: describeLogGroupsHandler as ToolModule<unknown, AwsCloudWatchProvider>["handler"],
};
