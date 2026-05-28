import type { ToolModule } from "@hugr/kernel/tool";
import type { StripeClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { QuarterlyTaxReconciliationInput } from "./schema.js";
import { quarterlyTaxReconciliationHandler } from "./handler.js";

export const tool: ToolModule<unknown, StripeClient> = {
  name: meta.name,
  description: meta.description,
  schema: QuarterlyTaxReconciliationInput,
  handler: quarterlyTaxReconciliationHandler as ToolModule<unknown, StripeClient>["handler"],
};
