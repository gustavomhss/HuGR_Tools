import type { ToolModule } from "@hugr/kernel/tool";
import type { VercelClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { DeploymentFailureTriageInput } from "./schema.js";
import { deploymentFailureTriageHandler } from "./handler.js";

export const tool: ToolModule<unknown, VercelClient> = {
  name: meta.name,
  description: meta.description,
  schema: DeploymentFailureTriageInput,
  handler: deploymentFailureTriageHandler as ToolModule<unknown, VercelClient>["handler"],
};
