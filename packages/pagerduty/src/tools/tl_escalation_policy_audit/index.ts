import type { ToolModule } from "@hugr/kernel/tool";
import type { PagerDutyClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { EscalationPolicyAuditInput } from "./schema.js";
import { escalationPolicyAuditHandler } from "./handler.js";

export const tool: ToolModule<unknown, PagerDutyClient> = {
  name: meta.name,
  description: meta.description,
  schema: EscalationPolicyAuditInput,
  handler: escalationPolicyAuditHandler as ToolModule<unknown, PagerDutyClient>["handler"],
};
