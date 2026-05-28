import type { ToolModule } from "@hugr/kernel/tool";
import type { StripeClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { TaxRateReadinessCheckInput } from "./schema.js";
import { taxRateReadinessCheckHandler } from "./handler.js";

export const tool: ToolModule<unknown, StripeClient> = {
  name: meta.name,
  description: meta.description,
  schema: TaxRateReadinessCheckInput,
  handler: taxRateReadinessCheckHandler as ToolModule<unknown, StripeClient>["handler"],
};
