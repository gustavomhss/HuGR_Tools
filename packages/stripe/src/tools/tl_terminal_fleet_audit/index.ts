import type { ToolModule } from "@hugr/kernel/tool";
import type { StripeClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { TerminalFleetAuditInput } from "./schema.js";
import { terminalFleetAuditHandler } from "./handler.js";

export const tool: ToolModule<unknown, StripeClient> = {
  name: meta.name,
  description: meta.description,
  schema: TerminalFleetAuditInput,
  handler: terminalFleetAuditHandler as ToolModule<unknown, StripeClient>["handler"],
};
