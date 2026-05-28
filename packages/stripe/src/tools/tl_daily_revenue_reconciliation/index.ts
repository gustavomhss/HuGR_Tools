import type { ToolModule } from "@hugr/kernel/tool";
import type { StripeClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { DailyRevenueReconciliationInput } from "./schema.js";
import { dailyRevenueReconciliationHandler } from "./handler.js";

export const tool: ToolModule<unknown, StripeClient> = {
  name: meta.name,
  description: meta.description,
  schema: DailyRevenueReconciliationInput,
  handler: dailyRevenueReconciliationHandler as ToolModule<unknown, StripeClient>["handler"],
};
