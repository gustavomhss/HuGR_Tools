import type { ToolModule } from "@hugr/kernel/tool";
import type { SageMakerClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { SagemakerTrainingJobsInput } from "./schema.js";
import { sagemakerTrainingJobsHandler } from "./handler.js";

export const tool: ToolModule<unknown, SageMakerClient> = {
  name: meta.name,
  description: meta.description,
  schema: SagemakerTrainingJobsInput,
  handler: sagemakerTrainingJobsHandler as ToolModule<unknown, SageMakerClient>["handler"],
};
