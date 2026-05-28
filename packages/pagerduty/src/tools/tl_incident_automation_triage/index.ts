import type { ToolModule } from "@hugr/kernel/tool";
import type { PagerDutyClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { IncidentAutomationTriageInput } from "./schema.js";
import { incidentAutomationTriageHandler } from "./handler.js";

export const tool: ToolModule<unknown, PagerDutyClient> = {
  name: meta.name,
  description: meta.description,
  schema: IncidentAutomationTriageInput,
  handler: incidentAutomationTriageHandler as ToolModule<unknown, PagerDutyClient>["handler"],
};
