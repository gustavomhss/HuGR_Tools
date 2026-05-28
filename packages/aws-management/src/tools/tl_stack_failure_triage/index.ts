import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsManagementProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { StackFailureTriageInput } from "./schema.js";
import { stackFailureTriageHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsManagementProvider> = {
  name: meta.name,
  description: meta.description,
  schema: StackFailureTriageInput,
  handler: stackFailureTriageHandler as ToolModule<unknown, AwsManagementProvider>["handler"],
};
