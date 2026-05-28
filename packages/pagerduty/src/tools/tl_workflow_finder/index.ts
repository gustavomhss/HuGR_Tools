import type { ToolModule } from "@hugr/kernel/tool";
import type { PagerDutyClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { WorkflowFinderInput } from "./schema.js";
import { workflowFinderHandler } from "./handler.js";

export const tool: ToolModule<unknown, PagerDutyClient> = {
  name: meta.name,
  description: meta.description,
  schema: WorkflowFinderInput,
  handler: workflowFinderHandler as ToolModule<unknown, PagerDutyClient>["handler"],
};
