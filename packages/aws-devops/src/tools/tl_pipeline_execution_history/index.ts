import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsDevopsProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { PipelineExecutionHistoryInput } from "./schema.js";
import { pipelineExecutionHistoryHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsDevopsProvider> = {
  name: meta.name,
  description: meta.description,
  schema: PipelineExecutionHistoryInput,
  handler: pipelineExecutionHistoryHandler as ToolModule<unknown, AwsDevopsProvider>["handler"],
};
