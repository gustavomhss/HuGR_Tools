import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsDataProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { GlueCrawlerStatusInput } from "./schema.js";
import { glueCrawlerStatusHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsDataProvider> = {
  name: meta.name,
  description: meta.description,
  schema: GlueCrawlerStatusInput,
  handler: glueCrawlerStatusHandler as ToolModule<unknown, AwsDataProvider>["handler"],
};
