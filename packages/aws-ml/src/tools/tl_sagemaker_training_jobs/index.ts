import type { ToolModule } from "@hugr/kernel/tool";
import type { SageMakerProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { SagemakerTrainingJobsInput } from "./schema.js";
import { sagemakerTrainingJobsHandler } from "./handler.js";

export const tool: ToolModule<unknown, SageMakerProvider> = {
  name: meta.name,
  description: meta.description,
  schema: SagemakerTrainingJobsInput,
  handler: sagemakerTrainingJobsHandler as ToolModule<unknown, SageMakerProvider>["handler"],
};
