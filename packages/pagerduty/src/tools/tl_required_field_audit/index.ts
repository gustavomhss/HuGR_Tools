import type { ToolModule } from "@hugr/kernel/tool";
import type { PagerDutyClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { RequiredFieldAuditInput } from "./schema.js";
import { requiredFieldAuditHandler } from "./handler.js";

export const tool: ToolModule<unknown, PagerDutyClient> = {
  name: meta.name,
  description: meta.description,
  schema: RequiredFieldAuditInput,
  handler: requiredFieldAuditHandler as ToolModule<unknown, PagerDutyClient>["handler"],
};
