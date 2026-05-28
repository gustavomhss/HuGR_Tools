import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsCloudWatchProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { GetDashboardInput } from "./schema.js";
import { getDashboardHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsCloudWatchProvider> = {
  name: meta.name,
  description: meta.description,
  schema: GetDashboardInput,
  handler: getDashboardHandler as ToolModule<unknown, AwsCloudWatchProvider>["handler"],
};
