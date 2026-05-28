import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsCloudWatchProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { LogErrorInvestigationInput } from "./schema.js";
import { logErrorInvestigationHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsCloudWatchProvider> = {
  name: meta.name,
  description: meta.description,
  schema: LogErrorInvestigationInput,
  handler: logErrorInvestigationHandler as ToolModule<unknown, AwsCloudWatchProvider>["handler"],
};
