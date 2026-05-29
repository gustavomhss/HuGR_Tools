import type { ToolModule } from "@hugr/kernel/tool";
import type { SageMakerProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { SagemakerPipelineStatusInput } from "./schema.js";
import { sagemakerPipelineStatusHandler } from "./handler.js";

export const tool: ToolModule<unknown, SageMakerProvider> = {
  name: meta.name,
  description: meta.description,
  schema: SagemakerPipelineStatusInput,
  handler: sagemakerPipelineStatusHandler as ToolModule<unknown, SageMakerProvider>["handler"],
};
