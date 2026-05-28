import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsMessagingProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { WorkflowExecutionTriageInput } from "./schema.js";
import { workflowExecutionTriageHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsMessagingProvider> = {
  name: meta.name,
  description: meta.description,
  schema: WorkflowExecutionTriageInput,
  handler: workflowExecutionTriageHandler as ToolModule<unknown, AwsMessagingProvider>["handler"],
};
