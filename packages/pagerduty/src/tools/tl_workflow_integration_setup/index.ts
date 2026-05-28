import type { ToolModule } from "@hugr/kernel/tool";
import type { PagerDutyClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { WorkflowIntegrationSetupInput } from "./schema.js";
import { workflowIntegrationSetupHandler } from "./handler.js";

export const tool: ToolModule<unknown, PagerDutyClient> = {
  name: meta.name,
  description: meta.description,
  schema: WorkflowIntegrationSetupInput,
  handler: workflowIntegrationSetupHandler as ToolModule<unknown, PagerDutyClient>["handler"],
};
