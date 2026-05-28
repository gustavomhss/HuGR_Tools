import type { ToolModule } from "@hugr/kernel/tool";
import type { StripeClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { BalanceFundFlowReconciliationInput } from "./schema.js";
import { balanceFundFlowReconciliationHandler } from "./handler.js";

export const tool: ToolModule<unknown, StripeClient> = {
  name: meta.name,
  description: meta.description,
  schema: BalanceFundFlowReconciliationInput,
  handler: balanceFundFlowReconciliationHandler as ToolModule<unknown, StripeClient>["handler"],
};
