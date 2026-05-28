import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsAiProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { ModelEvaluationResultsInput } from "./schema.js";
import { modelEvaluationResultsHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsAiProvider> = {
  name: meta.name,
  description: meta.description,
  schema: ModelEvaluationResultsInput,
  handler: modelEvaluationResultsHandler as ToolModule<unknown, AwsAiProvider>["handler"],
};
