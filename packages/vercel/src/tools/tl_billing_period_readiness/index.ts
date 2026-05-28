import type { ToolModule } from "@hugr/kernel/tool";
import type { VercelClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { BillingPeriodReadinessInput } from "./schema.js";
import { billingPeriodReadinessHandler } from "./handler.js";

export const tool: ToolModule<unknown, VercelClient> = {
  name: meta.name,
  description: meta.description,
  schema: BillingPeriodReadinessInput,
  handler: billingPeriodReadinessHandler as ToolModule<unknown, VercelClient>["handler"],
};
