import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsManagementProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { StackDriftDetectionInput } from "./schema.js";
import { stackDriftDetectionHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsManagementProvider> = {
  name: meta.name,
  description: meta.description,
  schema: StackDriftDetectionInput,
  handler: stackDriftDetectionHandler as ToolModule<unknown, AwsManagementProvider>["handler"],
};
