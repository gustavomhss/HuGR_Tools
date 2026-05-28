import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsDataProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { AthenaQueryPerformanceInput } from "./schema.js";
import { athenaQueryPerformanceHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsDataProvider> = {
  name: meta.name,
  description: meta.description,
  schema: AthenaQueryPerformanceInput,
  handler: athenaQueryPerformanceHandler as ToolModule<unknown, AwsDataProvider>["handler"],
};
