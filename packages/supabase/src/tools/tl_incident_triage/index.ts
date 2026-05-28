import type { ToolModule } from "@hugr/kernel/tool";
import type { SupabaseProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { IncidentTriageInput } from "./schema.js";
import { incidentTriageHandler } from "./handler.js";

export const tool: ToolModule<unknown, SupabaseProvider> = {
  name: meta.name,
  description: meta.description,
  schema: IncidentTriageInput,
  handler: incidentTriageHandler as ToolModule<unknown, SupabaseProvider>["handler"],
};
