import type { ToolModule } from "@hugr/kernel/tool";
import type { StripeClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { TerminalEodReconciliationInput } from "./schema.js";
import { terminalEodReconciliationHandler } from "./handler.js";

export const tool: ToolModule<unknown, StripeClient> = {
  name: meta.name,
  description: meta.description,
  schema: TerminalEodReconciliationInput,
  handler: terminalEodReconciliationHandler as ToolModule<unknown, StripeClient>["handler"],
};
