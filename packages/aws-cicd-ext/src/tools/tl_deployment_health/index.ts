import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsCicdExtProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { DeploymentHealthInput } from "./schema.js";
import { deploymentHealthHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsCicdExtProvider> = {
  name: meta.name,
  description: meta.description,
  schema: DeploymentHealthInput,
  handler: deploymentHealthHandler as ToolModule<unknown, AwsCicdExtProvider>["handler"],
};
