import type { ToolModule } from "@hugr/kernel/tool";
import type { PagerDutyClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { RelatedIncidentAuditInput } from "./schema.js";
import { relatedIncidentAuditHandler } from "./handler.js";

export const tool: ToolModule<unknown, PagerDutyClient> = {
  name: meta.name,
  description: meta.description,
  schema: RelatedIncidentAuditInput,
  handler: relatedIncidentAuditHandler as ToolModule<unknown, PagerDutyClient>["handler"],
};
