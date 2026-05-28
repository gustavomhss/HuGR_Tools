import type { ToolModule } from "@hugr/kernel/tool";
import type { PagerDutyClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { EscalationResolverInput } from "./schema.js";
import { escalationResolverHandler } from "./handler.js";

export const tool: ToolModule<unknown, PagerDutyClient> = {
  name: meta.name,
  description: meta.description,
  schema: EscalationResolverInput,
  handler: escalationResolverHandler as ToolModule<unknown, PagerDutyClient>["handler"],
};
