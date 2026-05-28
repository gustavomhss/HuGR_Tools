import type { ToolModule } from "@hugr/kernel/tool";
import type { PagerDutyClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { WebhookTeamScopeInput } from "./schema.js";
import { webhookTeamScopeHandler } from "./handler.js";

export const tool: ToolModule<unknown, PagerDutyClient> = {
  name: meta.name,
  description: meta.description,
  schema: WebhookTeamScopeInput,
  handler: webhookTeamScopeHandler as ToolModule<unknown, PagerDutyClient>["handler"],
};
