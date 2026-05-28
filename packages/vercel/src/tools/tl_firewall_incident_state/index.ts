import type { ToolModule } from "@hugr/kernel/tool";
import type { VercelClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { FirewallIncidentStateInput } from "./schema.js";
import { firewallIncidentStateHandler } from "./handler.js";

export const tool: ToolModule<unknown, VercelClient> = {
  name: meta.name,
  description: meta.description,
  schema: FirewallIncidentStateInput,
  handler: firewallIncidentStateHandler as ToolModule<unknown, VercelClient>["handler"],
};
