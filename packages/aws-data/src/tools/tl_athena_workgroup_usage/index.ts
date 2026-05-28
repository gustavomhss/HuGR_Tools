import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsDataProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { AthenaWorkgroupUsageInput } from "./schema.js";
import { athenaWorkgroupUsageHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsDataProvider> = {
  name: meta.name,
  description: meta.description,
  schema: AthenaWorkgroupUsageInput,
  handler: athenaWorkgroupUsageHandler as ToolModule<unknown, AwsDataProvider>["handler"],
};
