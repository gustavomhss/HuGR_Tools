import type { ToolModule } from "@hugr/kernel/tool";
import type { PagerDutyClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { OncallProgramHealthAuditInput } from "./schema.js";
import { oncallProgramHealthAuditHandler } from "./handler.js";

export const tool: ToolModule<unknown, PagerDutyClient> = {
  name: meta.name,
  description: meta.description,
  schema: OncallProgramHealthAuditInput,
  handler: oncallProgramHealthAuditHandler as ToolModule<unknown, PagerDutyClient>["handler"],
};
