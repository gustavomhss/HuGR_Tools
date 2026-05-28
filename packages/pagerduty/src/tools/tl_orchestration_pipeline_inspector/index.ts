import type { ToolModule } from "@hugr/kernel/tool";
import type { PagerDutyClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { OrchestrationPipelineInspectorInput } from "./schema.js";
import { orchestrationPipelineInspectorHandler } from "./handler.js";

export const tool: ToolModule<unknown, PagerDutyClient> = {
  name: meta.name,
  description: meta.description,
  schema: OrchestrationPipelineInspectorInput,
  handler: orchestrationPipelineInspectorHandler as ToolModule<unknown, PagerDutyClient>["handler"],
};
