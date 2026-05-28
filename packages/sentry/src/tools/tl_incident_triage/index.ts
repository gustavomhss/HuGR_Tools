import type { ToolModule } from "@hugr/kernel/tool";
import type { SentryClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { IncidentTriageInput } from "./schema.js";
import { incidentTriageHandler } from "./handler.js";

export const tool: ToolModule<unknown, SentryClient> = {
  name: meta.name,
  description: meta.description,
  schema: IncidentTriageInput,
  handler: incidentTriageHandler as ToolModule<unknown, SentryClient>["handler"],
};
