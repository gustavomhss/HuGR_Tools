import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsDevopsProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { PipelineHealthDashboardInput } from "./schema.js";
import { pipelineHealthDashboardHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsDevopsProvider> = {
  name: meta.name,
  description: meta.description,
  schema: PipelineHealthDashboardInput,
  handler: pipelineHealthDashboardHandler as ToolModule<unknown, AwsDevopsProvider>["handler"],
};
