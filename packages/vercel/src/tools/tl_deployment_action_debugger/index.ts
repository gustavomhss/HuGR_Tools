import type { ToolModule } from "@hugr/kernel/tool";
import type { VercelClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { DeploymentActionDebuggerInput } from "./schema.js";
import { deploymentActionDebuggerHandler } from "./handler.js";

export const tool: ToolModule<unknown, VercelClient> = {
  name: meta.name,
  description: meta.description,
  schema: DeploymentActionDebuggerInput,
  handler: deploymentActionDebuggerHandler as ToolModule<unknown, VercelClient>["handler"],
};
