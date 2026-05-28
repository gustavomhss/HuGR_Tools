import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsCloudWatchProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { DescribeLogStreamsInput } from "./schema.js";
import { describeLogStreamsHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsCloudWatchProvider> = {
  name: meta.name,
  description: meta.description,
  schema: DescribeLogStreamsInput,
  handler: describeLogStreamsHandler as ToolModule<unknown, AwsCloudWatchProvider>["handler"],
};
