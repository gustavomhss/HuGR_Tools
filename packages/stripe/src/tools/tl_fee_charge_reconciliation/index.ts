import type { ToolModule } from "@hugr/kernel/tool";
import type { StripeClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { FeeChargeReconciliationInput } from "./schema.js";
import { feeChargeReconciliationHandler } from "./handler.js";

export const tool: ToolModule<unknown, StripeClient> = {
  name: meta.name,
  description: meta.description,
  schema: FeeChargeReconciliationInput,
  handler: feeChargeReconciliationHandler as ToolModule<unknown, StripeClient>["handler"],
};
