import type { ToolModule } from "@hugr/kernel/tool";
import type { PagerDutyClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { DeploymentRcaInput } from "./schema.js";
import { deploymentRcaHandler } from "./handler.js";

export const tool: ToolModule<unknown, PagerDutyClient> = {
  name: meta.name,
  description: meta.description,
  schema: DeploymentRcaInput,
  handler: deploymentRcaHandler as ToolModule<unknown, PagerDutyClient>["handler"],
};
