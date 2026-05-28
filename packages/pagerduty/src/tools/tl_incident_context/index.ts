import type { ToolModule } from "@hugr/kernel/tool";
import type { PagerDutyClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { IncidentContextInput } from "./schema.js";
import { incidentContextHandler } from "./handler.js";

export const tool: ToolModule<unknown, PagerDutyClient> = {
  name: meta.name,
  description: meta.description,
  schema: IncidentContextInput,
  handler: incidentContextHandler as ToolModule<unknown, PagerDutyClient>["handler"],
};
