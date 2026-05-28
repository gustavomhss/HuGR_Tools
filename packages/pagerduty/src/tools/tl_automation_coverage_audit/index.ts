import type { ToolModule } from "@hugr/kernel/tool";
import type { PagerDutyClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { AutomationCoverageAuditInput } from "./schema.js";
import { automationCoverageAuditHandler } from "./handler.js";

export const tool: ToolModule<unknown, PagerDutyClient> = {
  name: meta.name,
  description: meta.description,
  schema: AutomationCoverageAuditInput,
  handler: automationCoverageAuditHandler as ToolModule<unknown, PagerDutyClient>["handler"],
};
