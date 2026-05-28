import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsDevopsProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { DeploymentReadinessInput } from "./schema.js";
import { deploymentReadinessHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsDevopsProvider> = {
  name: meta.name,
  description: meta.description,
  schema: DeploymentReadinessInput,
  handler: deploymentReadinessHandler as ToolModule<unknown, AwsDevopsProvider>["handler"],
};
