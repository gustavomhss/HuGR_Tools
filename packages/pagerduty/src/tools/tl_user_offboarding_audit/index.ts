import type { ToolModule } from "@hugr/kernel/tool";
import type { PagerDutyClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { UserOffboardingAuditInput } from "./schema.js";
import { userOffboardingAuditHandler } from "./handler.js";

export const tool: ToolModule<unknown, PagerDutyClient> = {
  name: meta.name,
  description: meta.description,
  schema: UserOffboardingAuditInput,
  handler: userOffboardingAuditHandler as ToolModule<unknown, PagerDutyClient>["handler"],
};
