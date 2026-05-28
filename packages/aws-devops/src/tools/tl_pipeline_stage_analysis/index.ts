import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsDevopsProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { PipelineStageAnalysisInput } from "./schema.js";
import { pipelineStageAnalysisHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsDevopsProvider> = {
  name: meta.name,
  description: meta.description,
  schema: PipelineStageAnalysisInput,
  handler: pipelineStageAnalysisHandler as ToolModule<unknown, AwsDevopsProvider>["handler"],
};
