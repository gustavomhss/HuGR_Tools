import type { ToolModule } from "@hugr/kernel/tool";
import type { VercelClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { FirewallBypassAuditInput } from "./schema.js";
import { firewallBypassAuditHandler } from "./handler.js";

export const tool: ToolModule<unknown, VercelClient> = {
  name: meta.name,
  description: meta.description,
  schema: FirewallBypassAuditInput,
  handler: firewallBypassAuditHandler as ToolModule<unknown, VercelClient>["handler"],
};
