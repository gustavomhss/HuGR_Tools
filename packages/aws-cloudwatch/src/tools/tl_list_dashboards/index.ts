import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsCloudWatchProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { ListDashboardsInput } from "./schema.js";
import { listDashboardsHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsCloudWatchProvider> = {
  name: meta.name,
  description: meta.description,
  schema: ListDashboardsInput,
  handler: listDashboardsHandler as ToolModule<unknown, AwsCloudWatchProvider>["handler"],
};
